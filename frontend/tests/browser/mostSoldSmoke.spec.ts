import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import {
  awaitMostSoldRun, cleanupSales, closeDesk, homeMostSold, mostSoldApi, mostSoldProducts, mostSoldRoutes, openDesk, outrank,
  reportsMostSold, soldOnDay, soldPaid, type Sale,
} from './mostSoldSupport';
import { dhakaDay } from './refundSupport';
import { openReports } from './reportsSupport';
import { openStorefront } from './storefrontSupport';

/**
 * Ticket 49 T7 smoke (E2E-49-47), part of the post-merge Sanity set with E2E-49-30 and `npm run probe` (e2e plan section
 * 11): one Product with a past-placed, Delivered and paid 99-unit Order is sized above every other Product and ranked by a
 * forced run; an anonymous visitor sees it first on the homepage, again after a reload; a Moderator sees it first on the
 * Reports card; a Customer at the staff page is turned away. The duration is attached to the report, not asserted.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at its first positive control: the staff Most Sold read and
 * the homepage row do not exist.
 */
test('E2E-49-47 a sold Product is first on the homepage and on the Moderator\'s Reports card; a Customer is turned away',
  { tag: ['@t49', '@t49-T7', '@smoke'] }, async ({ browser, actors, api, page }, testInfo) => {
    test.setTimeout(360_000);
    const started = Date.now();
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [product] = await mostSoldProducts(admin, 'Most Sold smoke', 1);
    const when = soldOnDay(dateOffset(today.today, -1));
    const moderator = await staffContext(browser, 'moderator');
    const customer = await userContext(browser, desk.customer);
    try {
      await soldPaid(desk, product, 99, when);
      const sales: Sale[] = [{ product, units: 99 }];
      await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const staff = await mostSoldApi(api).staff(desk.staff).read();
      expect(staff.items[0].productId, 'positive control: the Product leads the staff list').toBe(product.id);

      await test.step('an anonymous visitor sees it first on the homepage, and again after a reload', async () => {
        const most = homeMostSold(page);
        await openStorefront(page, '/');
        await expect(most.heading).toBeVisible();
        expect((await most.names())[0]).toBe(product.name);
        expect((await page.reload())?.status()).toBe(200);
        expect((await most.names())[0]).toBe(product.name);
      });

      await test.step('a Moderator sees it first on the Reports card', async () => {
        await openReports(moderator.page);
        const card = reportsMostSold(moderator.page);
        await expect(card.heading).toBeVisible();
        const rows = await card.table2d();
        expect(rows[0][1]).toBe(product.name);
        expect(rows[0][3].replace(/,/g, '')).toBe(String(staff.items[0].units));
      });

      await test.step('a Customer at the staff page is turned away', async () => {
        await settledGoto(customer.page, mostSoldRoutes.reports);
        await expect(customer.page).toHaveURL(/\/account(\?|$)/);
        await expect(reportsMostSold(customer.page).section).toHaveCount(0);
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      try { await cleanupSales(desk, [product], today.today); } finally {
        await moderator.context.close();
        await customer.context.close();
        await closeDesk(desk);
      }
      today.assertSameDay();
    }
  });
