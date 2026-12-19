import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { deactivateProduct, test } from './cartSupport';
import { returnedOrder } from './deliveryOutcomeSupport';
import { readyOrder, settledGoto, userContext } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import {
  awaitMostSoldRun, cleanupSales, closeDesk, homeMostSold, mostSoldApi, mostSoldProducts, mostSoldRoutes, openDesk, outrank,
  placeInsideWindow, placeUnits, reportsMostSold, soldOnDay, soldPaid, type Sale,
} from './mostSoldSupport';
import { accountSender, approvedRefund, dhakaDay, recordedRefund, syntheticRefundReference } from './refundSupport';
import { collectedOn, openReports } from './reportsSupport';
import { revisedOrder } from './revisionSupport';
import { openStorefront } from './storefrontSupport';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 49 demonstration');

/** The checked-out revision, with a marker when the working tree has changes; `unknown` when git is unavailable. */
function revision(): string {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
    return dirty ? `${head}+working-changes` : head;
  } catch {
    return 'unknown';
  }
}

/**
 * Ticket 49 T8 demonstration (E2E-49-60) with synthetic users. Writes `steps.txt` per browser project under
 * `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases (never a Tracking Number, id, name,
 * mobile, address, username or password), and a screenshot per step that illustrates and does not prove. Units are the
 * test's own sums plus the padding the shared schema needs (`outrank`); every sale is moved out of the window in `finally`.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at step 1: the homepage has no Most Sold row.
 */
test('E2E-49-60 the Most Sold demonstration runs end to end', { tag: ['@t49', '@t49-T8'] },
  async ({ browser, actors, api, page }, testInfo) => {
    test.setTimeout(900_000);
    const root = process.env.MEDI_WISH_DEMO_DIR!;
    expect(path.isAbsolute(root), 'MEDI_WISH_DEMO_DIR must be an absolute path').toBe(true);
    const fromRepository = path.relative(path.resolve(import.meta.dirname, '../../..'), root);
    expect(fromRepository.startsWith('..') || path.isAbsolute(fromRepository),
      'MEDI_WISH_DEMO_DIR must be outside the repository').toBe(true);
    const project = path.join(root, testInfo.project.name);
    mkdirSync(project, { recursive: true });
    const directory = mkdtempSync(path.join(project, 'run-'));
    const rev = revision();
    const record = async (shown: Page, step: number, observed: string) => {
      appendFileSync(path.join(directory, 'steps.txt'),
        `${new Date().toISOString()} revision=${rev} step=${step} result=PASS observed=${observed}\n`, 'utf8');
      await shown.screenshot({ path: path.join(directory, `step-${step}.png`), fullPage: true });
    };

    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [kept, reduced, returned, inactive, refunded] = await mostSoldProducts(admin, 'Most Sold demo', 5);
    const moderator = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(moderator.user);
    const customerSession = await ApiSession.signIn(desk.customer);
    const customer = await userContext(browser, desk.customer);
    const when = soldOnDay(dateOffset(today.today, -1));
    const staffName = desk.staff.user.username;
    const contexts = [moderator.context, customer.context];
    try {
      await soldPaid(desk, kept, 2, when);
      const reducedOrder = await placeUnits(desk, reduced, 3);
      await readyOrder(desk.staff, reducedOrder, desk.courier);
      const revised = await revisedOrder(desk.staff, reducedOrder, { 1: 2 });
      await collectedOn(desk.staff, reducedOrder, desk.courier, when, { revised });
      // the returned parcel lies inside the window (moved after it is returned), so only its status keeps it out
      const returnedParcel = await placeUnits(desk, returned, 99);
      await returnedOrder(desk.staff, returnedParcel, desk.courier);
      placeInsideWindow(returnedParcel.trackingNumber, when.placed, dateOffset(today.today, -1));
      await soldPaid(desk, inactive, 2, when);
      const refundOrder = await placeUnits(desk, refunded, 2);
      const refundCollected = await collectedOn(desk.staff, refundOrder, desk.courier, when);
      const approval = await approvedRefund(desk.staff, staffName, accountSender(customerSession),
        { ...refundOrder, placedAt: when.placed }, refundCollected, { amount: refundCollected.amount });
      await recordedRefund(desk.staff, staffName, refundCollected, approval,
        { amount: refundCollected.amount, refundedOn: today.today, reference: syntheticRefundReference() });

      const counted: Sale[] = [{ product: kept, units: 2 }, { product: reduced, units: 2 }, { product: inactive, units: 2 },
        { product: refunded, units: 2 }];
      const padding = await outrank(desk, counted, when);
      await awaitMostSoldRun();
      const units = 2 + 99 * padding;
      const most = homeMostSold(page);
      const readStaff = async () => new Map((await mostSoldApi(api).staff(mSession).read()).items.map((row) => [row.productId, row.units]));

      await test.step('1: a Product with two packs sold, delivered, paid and kept is listed with its units', async () => {
        await openStorefront(page, '/');
        await expect(most.card(kept.name)).toBeVisible();
        expect((await readStaff()).get(kept.id)).toBe(units);
        await record(page, 1, 'a kept sale is listed');
      });

      await test.step('2: a full money-only Refund does not remove the sale from the count', async () => {
        await expect(most.card(refunded.name)).toBeVisible();
        expect((await readStaff()).get(refunded.id)).toBe(units);
        await record(page, 2, 'a refunded sale is still counted');
      });

      await test.step('3: an Order reduced from three packs to two counts two', async () => {
        await expect(most.card(reduced.name)).toBeVisible();
        expect((await readStaff()).get(reduced.id)).toBe(units);
        await record(page, 3, 'a reduced Order counts the reduced packs');
      });

      await test.step('4: a parcel returned from Out for delivery is not counted', async () => {
        await expect(most.card(returned.name)).toHaveCount(0);
        expect((await readStaff()).has(returned.id)).toBe(false);
        await record(page, 4, 'a returned parcel is not listed');
      });

      await test.step('5: an inactive Product leaves the row at once', async () => {
        await expect(most.card(inactive.name)).toBeVisible();
        await deactivateProduct(admin, inactive.id);
        expect((await page.reload())?.status()).toBe(200);
        await expect(most.card(inactive.name)).toHaveCount(0);
        expect((await readStaff()).has(inactive.id)).toBe(false);
        await record(page, 5, 'an inactive Product is not listed');
      });

      await test.step('6: the Moderator card matches the API, and a Customer is turned away', async () => {
        await openReports(moderator.page);
        const card = reportsMostSold(moderator.page);
        const staff = await mostSoldApi(api).staff(mSession).read();
        await expect(card.rows).toHaveCount(staff.items.length);
        expect((await card.table2d()).map((row) => row[1])).toEqual(staff.items.map((row) => row.name));
        await settledGoto(customer.page, mostSoldRoutes.reports);
        await expect(customer.page).toHaveURL(/\/account(\?|$)/);
        await expect(reportsMostSold(customer.page).section).toHaveCount(0);
        await record(moderator.page, 6, 'the staff card matches and a Customer is refused');
      });
    } finally {
      try { await cleanupSales(desk, [kept, reduced, returned, inactive, refunded], today.today); } finally {
        for (const context of contexts) await context.close();
        await customerSession.dispose();
        await mSession.dispose();
        await closeDesk(desk);
      }
      today.assertSameDay();
    }
  });
