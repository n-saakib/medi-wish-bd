import type { Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { apiLogEntriesSince, apiLogMark } from './catalogCacheSupport';
import { expect, staffContext, updateProduct } from './catalogSupport';
import { deactivateProduct, test } from './cartSupport';
import { openClocked, tick } from './dashboardSupport';
import { dateOffset } from './discountSupport';
import {
  awaitMostSoldRun, cleanupSales, closeDesk, expectParity, holdMostSoldProductsLock, homeMostSold, makeMostSoldRunDue,
  mostSoldApi, mostSoldCopy, mostSoldProducts, mostSoldRoutes, openDesk, outrank, readMostSoldRun, reportsMostSold, soldOnDay,
  soldPaid, type Sale,
} from './mostSoldSupport';
import { dhakaDay } from './refundSupport';
import { awaitReportSettled, captureReports, installReportRequestCounter, openReports, reportRequestCount } from './reportsSupport';
import { openStorefront, storefront } from './storefrontSupport';

/**
 * Ticket 49 T6 regression and recovery cases (E2E-49-43, 45, 46): a deactivated Product leaves the row and returns when it
 * is active again; a failed nightly run keeps the last good list and a later run replaces it; and neither the Dashboard's
 * 30 s reads nor the Reports page's 4-minute refresh ever read the ranking again. The schema is shared, so each case sizes
 * its Products with `outrank` and removes its sales in `finally`.
 *
 * Written test-first on 2026-12-19. Before the feature each test fails at its first positive control: the Most Sold routes
 * and the homepage row do not exist.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t49', '@t49-T6', ...extra] });

/** Counts the staff Most Sold reads `page` sends from now on. */
function countMostSoldReads(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === mostSoldRoutes.staff) count += 1;
  });
  return () => count;
}

test('E2E-49-43 a deactivated Product leaves the row, its page is 404 and the staff list omits it; active again, it returns',
  t6('@regression', '@cross-14-49'), async ({ actors, api, page }) => {
    test.setTimeout(480_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [x1, x2, x3] = await mostSoldProducts(admin, 'Most Sold inactive', 3);
    const when = soldOnDay(dateOffset(today.today, -1));
    try {
      const sales: Sale[] = [{ product: x1, units: 30 }, { product: x2, units: 20 }, { product: x3, units: 10 }];
      for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
      await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const view = storefront(page);
      const most = homeMostSold(page);
      const ours = [x1.name, x2.name, x3.name];
      const inOrder = async () => (await most.names()).filter((name) => ours.includes(name));
      await openStorefront(page, '/');
      expect(await inOrder(), 'positive control: all three, in rank order').toEqual(ours);

      const inactive = await deactivateProduct(admin, x2.id);
      expect((await page.reload())?.status()).toBe(200);
      expect(await inOrder(), 'X2 is gone; X1 and X3 keep their order').toEqual([x1.name, x3.name]);
      const staff = await mostSoldApi(api).staff(desk.staff).read();
      expect(staff.items.map((row) => row.productId), 'the staff list omits X2').not.toContain(x2.id);
      expectParity(await mostSoldApi(api).public.read(), staff);
      const response = await page.goto(`/products/${x2.id}`);
      expect(response?.status(), 'the inactive Product page').toBe(404);
      await expect(view.notFoundTitle).toBeVisible();

      await updateProduct(admin, inactive, { active: true });
      await openStorefront(page, '/');
      expect(await inOrder(), 'X2 returns in its rank').toEqual(ours);
      expect((await mostSoldApi(api).staff(desk.staff).read()).items.map((row) => row.productId)).toContain(x2.id);
    } finally {
      try { await cleanupSales(desk, [x1, x2, x3], today.today); } finally { await closeDesk(desk); }
      today.assertSameDay();
    }
  });

test('E2E-49-45 a failed run keeps the last good list and says so in the log; the next good run replaces it',
  t6('@recovery', '@regression'), async ({ browser, actors, api, page }) => {
    test.setTimeout(480_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [x1, x2] = await mostSoldProducts(admin, 'Most Sold recovery', 2);
    const when = soldOnDay(dateOffset(today.today, -1));
    const moderator = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(moderator.user);
    try {
      const sales: Sale[] = [{ product: x1, units: 20 }, { product: x2, units: 10 }];
      for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
      await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const good = await mostSoldApi(api).staff(mSession).read();
      const goodPublic = await mostSoldApi(api).public.read();
      const goodRun = readMostSoldRun();
      expect(goodRun, 'positive control: a run row exists').not.toBeNull();
      const most = homeMostSold(page);
      await openStorefront(page, '/');
      const goodNames = await most.names();
      expect(goodNames.slice(0, 2)).toEqual([x1.name, x2.name]);

      const mark = apiLogMark();
      let stuck: ReturnType<typeof readMostSoldRun> = null;
      await test.step('a held table lock makes the due run fail: logged, nothing changed, the old list still shows', async () => {
        await holdMostSoldProductsLock(async () => {
          makeMostSoldRunDue();
          stuck = readMostSoldRun();
          // The job waits for its statement timeout (3 s) before it fails, so the line is polled for, never slept for.
          await expect.poll(() => apiLogEntriesSince(mark).some((entry) =>
            JSON.stringify(entry).includes('Most Sold recalculation failed:')),
          { message: 'the failed run is logged', timeout: 30_000 }).toBe(true);
          expect(readMostSoldRun(), 'a failed run changes neither computed_at nor business_date').toEqual(stuck);
          expect((await mostSoldApi(api).staff(mSession).read()), 'the staff list is the last good one').toEqual(good);
          expect(await mostSoldApi(api).public.read(), 'the public list is the last good one').toEqual(goodPublic);
          await openReports(moderator.page);
          const card = reportsMostSold(moderator.page);
          await expect(card.section).toContainText(mostSoldCopy.freshness(good.calculatedAt!, good.windowStart!, good.windowEnd!));
          expect((await card.table2d()).map((row) => row[1])).toEqual(good.items.map((row) => row.name));
          expect((await page.reload())?.status()).toBe(200);
          expect(await most.names(), 'the homepage keeps the last good list').toEqual(goodNames);
        });
      });

      await test.step('once the lock is released the next run succeeds and the card shows the new time', async () => {
        await expect.poll(() => readMostSoldRun()?.computedAt, { message: 'computed_at changes', timeout: 30_000 })
          .not.toBe(goodRun!.computedAt);
        const fresh = await mostSoldApi(api).staff(mSession).read();
        expect(fresh.calculatedAt, 'the staff read reports the new run').not.toBe(good.calculatedAt);
        await openReports(moderator.page);
        await expect(reportsMostSold(moderator.page).section)
          .toContainText(mostSoldCopy.freshness(fresh.calculatedAt!, fresh.windowStart!, fresh.windowEnd!));
      });
    } finally {
      try { await cleanupSales(desk, [x1, x2], today.today); } finally {
        await moderator.context.close();
        await mSession.dispose();
        await closeDesk(desk);
      }
      today.assertSameDay();
    }
  });

test('E2E-49-46 the card is read once on the Reports page and never again by its refresh; the Dashboard never reads it',
  t6('@regression', '@cross-48-49', '@cross-50-49'), async ({ browser }) => {
    test.setTimeout(360_000);
    const today = dhakaDay();
    const board = await staffContext(browser, 'moderator');
    const reports = await staffContext(browser, 'moderator');
    try {
      const run = readMostSoldRun();
      expect(run, 'positive control: the ranking has been calculated').not.toBeNull();

      await test.step('three 30 s Dashboard reads send no Most Sold request and the page shows no Most Sold', async () => {
        const boardReads = countMostSoldReads(board.page);
        await openClocked(board.page);
        for (let reads = 0; reads < 3; reads += 1) await tick(board.page, 30_000);
        expect(boardReads(), 'the Dashboard never reads Most Sold').toBe(0);
        await expect(board.page.getByRole('main').getByText(mostSoldCopy.title, { exact: true })).toHaveCount(0);
      });

      await test.step('the Reports card is read once; the 4-minute refresh reads the summary again and not the card', async () => {
        const page = reports.page;
        const cardReads = countMostSoldReads(page);
        await installReportRequestCounter(page);
        await page.clock.install();
        const capture = captureReports(page);
        await openReports(page);
        await awaitReportSettled(page, capture);
        await expect(reportsMostSold(page).heading).toBeVisible();
        await page.clock.pauseAt(new Date(Date.now() + 1000));
        expect(cardReads(), 'one read of the card on mount').toBe(1);
        const summaries = await reportRequestCount(page);
        const seen = capture.answered().length;
        await page.clock.runFor(240_000);
        await awaitReportSettled(page, capture, seen);
        await page.clock.runFor(100);
        expect(await reportRequestCount(page), 'the scheduled refresh read the summary').toBeGreaterThan(summaries);
        expect(cardReads(), 'and not the card').toBe(1);
      });

      // a Dhaka midnight during the case starts a real run of its own: an environment block, not a failure of the pages
      today.assertSameDay();
      expect(readMostSoldRun(), 'neither page changed the stored run').toEqual(run);
    } finally {
      await board.context.close();
      await reports.context.close();
    }
  });
