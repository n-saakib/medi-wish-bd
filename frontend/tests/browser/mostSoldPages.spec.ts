import type { Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { cartCopy, cartUi, expectHeaderCount, openCart, test } from './cartSupport';
import { deliveredOrder, returnedOrder } from './deliveryOutcomeSupport';
import { cancelledOrder } from './cancellationSupport';
import { readyOrder, settledGoto, userContext } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import {
  closeDesk, awaitMostSoldRun, checkPublicBody, cleanupSales, expectParity, homeMostSold, mostSoldApi, mostSoldCopy,
  mostSoldFailure as failure, mostSoldProducts, mostSoldRoutes, openDesk, outrank, placeInsideWindow, placeUnits, reportsMostSold,
  soldOnDay, soldPaid,
  storedMostSoldIds, stubMostSold, type Sale,
} from './mostSoldSupport';
import { accountSender, approvedRefund, dhakaDay, recordedRefund, syntheticRefundReference } from './refundSupport';
import { revisedOrder } from './revisionSupport';
import { openStorefront, serverHtml, storefront } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiUrl, frontendUrl } from './testApi';
import {
  awaitReportSettled, collectedOn, dhakaInstant, displayFigures, failReads, figuresOf, openReports, reportApi, reportUi,
} from './reportsSupport';

/**
 * Ticket 49 T5 page cases (E2E-49-40, 41, 44, 49, 50): the homepage row after a real nightly run, the mixed Order lifecycle
 * the ranking counts, the staff card and its authority, the cached homepage after a new run, and the card's states. The
 * schema is shared and the ranking is global, so every case sizes its Products above every other Product with `outrank`
 * (99-unit paid Orders, at most five rounds, else an environment block), adds the expected units by hand, and removes its
 * sales in `finally` (`cleanupSales`). The run is forced with `awaitMostSoldRun`, never waited for until 00:00.
 *
 * Written test-first on 2026-12-19. Before the feature each test fails at its first positive control: the Most Sold routes,
 * the homepage row and the Reports card do not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t49', '@t49-T5', ...extra] });

/** The Dhaka instant `minutes` before now, with no fractional seconds. */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Every request URL `page` sends, with whether it carried an Authorization header. */
function watchRequests(page: Page) {
  const seen: { url: URL; authorized: boolean }[] = [];
  const pending: Promise<void>[] = [];
  page.on('request', (request) => {
    pending.push(request.allHeaders().then((headers) => {
      seen.push({ url: new URL(request.url()), authorized: 'authorization' in headers });
    }, () => undefined));
  });
  return {
    async settled() { await Promise.all(pending); return seen; },
  };
}

test('E2E-49-40 after a real run the homepage ranks the Products, matches the staff list, and each card adds, opens and survives a reload',
  t5('@smoke', '@regression'), async ({ browser, actors, api, page }) => {
    test.setTimeout(480_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [x1, x2, x3] = await mostSoldProducts(admin, 'Most Sold pages', 3);
    const when = soldOnDay(dateOffset(today.today, -1));
    try {
      const sales: Sale[] = [{ product: x1, units: 30 }, { product: x2, units: 20 }, { product: x3, units: 10 }];
      for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
      const padding = await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const expected = sales.map((sale) => ({ name: sale.product.name, id: sale.product.id, units: sale.units + 99 * padding }));

      const staff = await mostSoldApi(api).staff(desk.staff).read();
      const cards = await mostSoldApi(api).public.read();
      expectParity(cards, staff);
      expect(staff.items.slice(0, 3).map((row) => ({ name: row.name, id: row.productId, units: row.units })),
        'X1 > X2 > X3 with the units the test added by hand').toEqual(expected);

      const view = storefront(page);
      const most = homeMostSold(page);
      await test.step('the server HTML already holds the row, ranked, before any script runs', async () => {
        const html = await serverHtml(browser, '/');
        expect(html.status).toBe(200);
        expect(html.html).toContain('id="most-sold"');
        expect(html.mostSoldCardNames.slice(0, 3)).toEqual(expected.map((row) => row.name));
        expect(html.mostSoldCardNames).toEqual(cards.map((card) => card.name));
      });

      await test.step('an anonymous visitor sees the row after Offers, with Categories and the category bar', async () => {
        await openStorefront(page, '/');
        await expect(most.heading).toBeVisible();
        await expect(most.window).toBeVisible();
        expect(await most.names()).toEqual(cards.map((card) => card.name));
        await expect(most.ranks.nth(0)).toContainText('#1');
        await expect(most.ranks.nth(2)).toContainText('#3');
        await expect(view.homeCategories).toBeVisible();
        await expect(view.categoryNav).toHaveCount(1);
      });

      await test.step('Add on the first ranked card puts X1 in the cart', async () => {
        await most.card(x1.name).getByRole('button', { name: cartCopy.addLabel(x1.name), exact: true }).click();
        await expectHeaderCount(page, 1);
        await openCart(page);
        await expect(cartUi(page).line(x1.name)).toBeVisible();
      });

      await test.step('the card opens the Product page and back returns to the same row', async () => {
        await openStorefront(page, '/');
        await most.card(x2.name).getByRole('link', { name: x2.name, exact: true }).click();
        await expect(page).toHaveURL(`/products/${x2.id}`);
        await page.goBack();
        await expect(most.heading).toBeVisible();
        expect((await most.names()).slice(0, 3)).toEqual(expected.map((row) => row.name));
      });

      await test.step('a reload and a new context show the same list', async () => {
        expect((await page.reload())?.status()).toBe(200);
        expect((await most.names()).slice(0, 3)).toEqual(expected.map((row) => row.name));
        const other = await browser.newContext({ baseURL: frontendUrl });
        try {
          const second = await other.newPage();
          await openStorefront(second, '/');
          expect(await homeMostSold(second).names()).toEqual(cards.map((card) => card.name));
        } finally {
          await other.close();
        }
      });
    } finally {
      try { await cleanupSales(desk, [x1, x2, x3], today.today); } finally { await closeDesk(desk); }
      today.assertSameDay();
    }
  });

test('E2E-49-41 a refunded Order and a revised line count; unpaid, returned, cancelled and out-of-window Orders do not',
  t5('@regression', '@cross-38-49', '@cross-39-49', '@cross-41-49', '@cross-42-49'), async ({ actors, api }) => {
    test.setTimeout(600_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [y1, y2, y3, y4, y5, y6, y7] = await mostSoldProducts(admin, 'Most Sold lifecycle', 7);
    const customerSession = await ApiSession.signIn(desk.customer);
    const when = soldOnDay(dateOffset(today.today, -1));
    const staffName = desk.staff.user.username;
    try {
      await test.step('Y1: 99 Delivered and paid, then a full money-only Refund', async () => {
        const order = await placeUnits(desk, y1, 99);
        const collected = await collectedOn(desk.staff, order, desk.courier, when);
        const dated = { ...order, placedAt: when.placed };
        const approval = await approvedRefund(desk.staff, staffName, accountSender(customerSession), dated, collected,
          { amount: collected.amount });
        await recordedRefund(desk.staff, staffName, collected, approval,
          { amount: collected.amount, refundedOn: today.today, reference: syntheticRefundReference() });
      });
      await test.step('Y2: ordered 99, revised down to 50 before it went out, then delivered and paid', async () => {
        const order = await placeUnits(desk, y2, 99);
        // an Order is revised while Ready for delivery (before it goes out), then picked up, delivered and paid
        await readyOrder(desk.staff, order, desk.courier);
        const revised = await revisedOrder(desk.staff, order, { 1: 50 });
        await collectedOn(desk.staff, order, desk.courier, when, { revised });
      });
      // Y3, Y4 and Y5 are 99 units each and moved to the window (D−1) after their status is reached: the status or the
      // missing payment is then the only reason they do not count, and a job that counted one would show 99 units
      const yesterday = dateOffset(today.today, -1);
      await test.step('Y3 delivered unpaid, Y4 returned, Y5 cancelled, Y6 placed 31 days ago and paid now', async () => {
        const unpaid = await placeUnits(desk, y3, 99);
        await deliveredOrder(desk.staff, unpaid, desk.courier);
        placeInsideWindow(unpaid.trackingNumber, when.placed, yesterday);
        const returned = await placeUnits(desk, y4, 99);
        await returnedOrder(desk.staff, returned, desk.courier);
        placeInsideWindow(returned.trackingNumber, when.placed, yesterday);
        const cancelled = await placeUnits(desk, y5, 99);
        await cancelledOrder(desk.staff, cancelled);
        placeInsideWindow(cancelled.trackingNumber, when.placed, yesterday);
        const now = minutesAgo(2);
        await collectedOn(desk.staff, await placeUnits(desk, y6, 99), desk.courier,
          { placed: dhakaInstant(dateOffset(today.today, -31), '10:00'), delivered: now, collected: now });
      });
      await test.step('Y7: placed yesterday, delivered and collected now', async () => {
        const now = minutesAgo(2);
        await collectedOn(desk.staff, await placeUnits(desk, y7, 10), desk.courier,
          { placed: when.placed, delivered: now, collected: now });
      });

      const sales: Sale[] = [{ product: y1, units: 99 }, { product: y2, units: 50 }, { product: y7, units: 10 }];
      const padding = await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const expected = sales.map((sale) => ({ id: sale.product.id, name: sale.product.name, units: sale.units + 99 * padding }));

      const staff = await mostSoldApi(api).staff(desk.staff).read();
      expect(staff.items.slice(0, 3).map((row) => ({ id: row.productId, name: row.name, units: row.units })),
        'Y1, Y2 and Y7, with the hand-added units').toEqual(expected);
      const absent = [y3, y4, y5, y6];
      const listed = staff.items.map((row) => row.productId);
      for (const product of absent) expect(listed, `${product.name} is not in the staff list`).not.toContain(product.id);
      const cards = await mostSoldApi(api).public.read();
      expectParity(cards, staff);
      for (const product of absent) {
        expect(cards.map((card) => card.id), `${product.name} is not in the public list`).not.toContain(product.id);
        expect(storedMostSoldIds(), `${product.name} has no stored row`).not.toContain(product.id);
      }
    } finally {
      try { await cleanupSales(desk, [y1, y2, y3, y4, y5, y6, y7], today.today); } finally {
        await customerSession.dispose();
        await closeDesk(desk);
      }
      today.assertSameDay();
    }
  });

test('E2E-49-44 Moderator and Admin read the card, other roles are turned away, and the public pages carry no staff data',
  t5('@security', '@cross-48-49', '@cross-50-49'), async ({ browser, actors, api }) => {
    test.setTimeout(480_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [x1, x2] = await mostSoldProducts(admin, 'Most Sold access', 2);
    const when = soldOnDay(dateOffset(today.today, -1));
    const moderator = await staffContext(browser, 'moderator');
    const owner = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(moderator.user);
    const contexts = [moderator.context, owner.context];
    try {
      const sales: Sale[] = [{ product: x1, units: 12 }, { product: x2, units: 7 }];
      for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
      await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const staff = await mostSoldApi(api).staff(mSession).read();

      for (const [role, page] of [['Moderator', moderator.page], ['Admin', owner.page]] as const) {
        await test.step(`${role} reads the card in the homepage order with its freshness line`, async () => {
          await openReports(page);
          const card = reportsMostSold(page);
          await expect(card.heading).toBeVisible();
          await expect(card.headers).toHaveText(mostSoldCopy.columns);
          await expect(card.rows).toHaveCount(staff.items.length);
          const table = await card.table2d();
          expect(table.map((row) => row[1])).toEqual(staff.items.map((row) => row.name));
          expect(table.map((row) => row[3].replace(/,/g, ''))).toEqual(staff.items.map((row) => String(row.units)));
          await expect(card.section).toContainText(mostSoldCopy.freshness(staff.calculatedAt!, staff.windowStart!, staff.windowEnd!));
          await expect(card.alert).toHaveCount(0);
        });
      }

      await test.step('the Reports totals are what the report route reads, with or without the card', async () => {
        const body = await reportApi(mSession).read({ period: 'LAST_30_DAYS' });
        const ui = reportUi(moderator.page);
        await openReports(moderator.page);
        await awaitReportSettled(moderator.page);
        await expect(ui.totals).toBeVisible();
        const shown = displayFigures(figuresOf(body));
        await expect(ui.tiles.orders.value).toHaveText(shown.orders);
        await expect(ui.tiles.original.value).toHaveText(shown.original);
        await expect(ui.tiles.collected.value).toHaveText(shown.collected);
        await expect(ui.tiles.refunded.value).toHaveText(shown.refunded);
        await expect(ui.tiles.net.value).toHaveText(shown.net);
        expect(await reportApi(mSession).read({ period: 'LAST_30_DAYS' }), 'the read did not move while the page was open')
          .toMatchObject(figuresOf(body));
      });

      const customer = await registerThroughApi(api);
      for (const [name, user] of [['Customer', customer], ['DeliveryPerson', desk.courier.user]] as const) {
        await test.step(`${name} is sent to the account page and no Most Sold read is made`, async () => {
          const staffSide = await userContext(browser, user);
          contexts.push(staffSide.context);
          const watch = watchRequests(staffSide.page);
          await settledGoto(staffSide.page, mostSoldRoutes.reports);
          await expect(staffSide.page).toHaveURL(/\/account(\?|$)/);
          await expect(reportsMostSold(staffSide.page).section).toHaveCount(0);
          expect((await watch.settled()).filter((entry) => entry.url.pathname === mostSoldRoutes.staff)).toEqual([]);
        });
      }

      await test.step('a signed-out visitor is sent to sign-in', async () => {
        const context = await browser.newContext({ baseURL: frontendUrl });
        contexts.push(context);
        const page = await context.newPage();
        const watch = watchRequests(page);
        await settledGoto(page, mostSoldRoutes.reports);
        await expect(page).toHaveURL(/\/sign-in(\?|$)/);
        expect((await watch.settled()).filter((entry) => entry.url.pathname === mostSoldRoutes.staff)).toEqual([]);
      });

      await test.step('the anonymous homepage carries no units, ids or customer data, and no staff or authorized request', async () => {
        const html = await serverHtml(browser, '/');
        expect(html.mostSoldCardNames).toContain(x1.name);
        // the shared card already renders `<span class="unit">` (the Sale Unit), so the raw HTML is checked for the JSON
        // key with a number (also as it appears escaped inside a script payload) and the rendered text below for the word;
        // the staff card's column title `"units":"Units"` ships in the shared message bundle and is copy, not data
        const row = html.html.slice(html.html.indexOf('id="most-sold"'));
        expect(row, 'no units key in the row or its script payload').not.toMatch(/\\*"units\\*":\d/);
        for (const secret of [desk.customer.username, desk.customer.email, desk.tracked[0]]) {
          if (secret !== '') expect(html.html, 'no customer or Order data in the page').not.toContain(secret);
        }
        const context = await browser.newContext({ baseURL: frontendUrl });
        contexts.push(context);
        const page = await context.newPage();
        const watch = watchRequests(page);
        await openStorefront(page, '/');
        await expect(homeMostSold(page).heading).toBeVisible();
        const renderedRow = await homeMostSold(page).section.innerText();
        expect(renderedRow, 'the rendered row names the Products').toContain(x1.name);
        expect(renderedRow, 'the rendered row shows no unit counts').not.toMatch(/\bunits?\b/i);
        const seen = await watch.settled();
        expect(seen.filter((entry) => entry.url.pathname.startsWith('/api/staff')), 'no staff request').toEqual([]);
        expect(seen.filter((entry) => entry.authorized), 'no request carried an Authorization header').toEqual([]);
        const response = await api.get(`${apiUrl}${mostSoldRoutes.public}`);
        const cards = checkPublicBody(await response.json());
        expect(JSON.stringify(cards), 'the public body has no units').not.toMatch(/"units"/);
      });
    } finally {
      try { await cleanupSales(desk, [x1, x2], today.today); } finally {
        for (const context of contexts) await context.close();
        await mSession.dispose();
        await closeDesk(desk);
      }
      today.assertSameDay();
    }
  });

test('E2E-49-49 a cached homepage shows the new first Product after the next run, with no manual cache bump',
  t5('@regression', '@cross-20-49'), async ({ actors, api, page }) => {
    test.setTimeout(480_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [x1, x2, x3, x4] = await mostSoldProducts(admin, 'Most Sold cache', 4);
    const when = soldOnDay(dateOffset(today.today, -1));
    try {
      const sales: Sale[] = [{ product: x1, units: 30 }, { product: x2, units: 20 }, { product: x3, units: 10 }];
      for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
      const padding = await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const most = homeMostSold(page);
      await openStorefront(page, '/');
      expect((await most.names()).slice(0, 3), 'the cached homepage ranks X1 first').toEqual([x1.name, x2.name, x3.name]);

      await test.step('X4 now outsells X1 and the next run moves it first; a reload shows it', async () => {
        for (let round = 0; round <= padding; round += 1) await soldPaid(desk, x4, 99, when);
        await awaitMostSoldRun();
        const cards = await mostSoldApi(api).public.read();
        expect(cards[0].id, 'the API ranks X4 first').toBe(x4.id);
        expect((await page.reload())?.status()).toBe(200);
        expect((await most.names())[0], 'the reloaded homepage ranks X4 first').toBe(x4.name);
      });
    } finally {
      try { await cleanupSales(desk, [x1, x2, x3, x4], today.today); } finally { await closeDesk(desk); }
      today.assertSameDay();
    }
  });

const never = { calculatedAt: null, windowStart: null, windowEnd: null, items: [] };
const empty = { calculatedAt: '2026-12-19T21:00:04.123456Z', windowStart: '2026-11-20', windowEnd: '2026-12-19', items: [] };

test.describe('E2E-49-50 the Reports card states', () => {
  test('E2E-49-50 never calculated and empty show their own lines; a failed read is an in-card alert with Retry that does not take focus',
    t5('@regression', '@recovery', '@cross-50-49'), async ({ browser }) => {
      test.setTimeout(240_000);
      const staff = await staffContext(browser, 'moderator');
      const page = staff.page;
      const card = reportsMostSold(page);
      let next: () => { status: number; body: unknown } = () => ({ status: 200, body: never });
      try {
        await stubMostSold(page, () => next());
        await test.step('never calculated: its own line, no table', async () => {
          await openReports(page);
          await expect(card.never).toBeVisible();
          await expect(card.table).toHaveCount(0);
          await expect(card.alert).toHaveCount(0);
        });

        await test.step('calculated but empty: its own line, with the freshness line', async () => {
          next = () => ({ status: 200, body: empty });
          await openReports(page);
          await expect(card.empty).toBeVisible();
          await expect(card.never).toHaveCount(0);
          await expect(card.freshness).toBeVisible();
        });

        await test.step('a failed read: an in-card alert and a Retry button, and focus stays where it was', async () => {
          next = () => failure(500, 'INTERNAL_ERROR');
          await openReports(page);
          await expect(card.alert).toHaveCount(1);
          await expect(card.alert).toContainText(mostSoldCopy.loadFailed);
          await expect(card.retry).toBeVisible();
          expect(await page.evaluate(() => document.activeElement?.closest('[role="alert"]') ?? null), 'the alert took no focus').toBeNull();
          await expect(reportUi(page).totals).toBeVisible();
        });

        await test.step('Retry that also fails keeps the alert; a Retry that succeeds replaces it with the list', async () => {
          await card.retry.click();
          await expect(card.alert).toHaveCount(1);
          next = () => ({ status: 200, body: empty });
          await card.retry.click();
          await expect(card.empty).toBeVisible();
          await expect(card.alert).toHaveCount(0);
          await expect(card.retry).toHaveCount(0);
        });
      } finally {
        await staff.context.close();
      }
    });

  test('E2E-49-50 a 403 shows the access-denied message in the card without focus; the summary Report is unaffected',
    t5('@regression', '@security'), async ({ browser }) => {
      test.setTimeout(240_000);
      const staff = await staffContext(browser, 'moderator');
      const page = staff.page;
      const card = reportsMostSold(page);
      try {
        await stubMostSold(page, () => failure(403, 'ACCESS_DENIED'));
        await openReports(page);
        await expect(card.alert).toContainText(mostSoldCopy.accessDenied);
        expect(await page.evaluate(() => document.activeElement?.closest('[role="alert"]') ?? null)).toBeNull();
        await expect(reportUi(page).totals).toBeVisible();
        await expect(reportUi(page).alert, 'only the card shows an alert').toHaveCount(1);
      } finally {
        await staff.context.close();
      }
    });

  test('E2E-49-50 a 401 ends the session as for every staff read; with both reads failing the alert is found inside the card',
    t5('@regression', '@security'), async ({ browser }) => {
      test.setTimeout(240_000);
      const ended = await staffContext(browser, 'moderator');
      const both = await staffContext(browser, 'moderator');
      const card = reportsMostSold(both.page);
      try {
        await test.step('a 401 on the Most Sold read sends the visitor to sign-in', async () => {
          await stubMostSold(ended.page, () => failure(401, 'AUTHENTICATION_REQUIRED'));
          await settledGoto(ended.page, mostSoldRoutes.reports);
          await expect(ended.page).toHaveURL(/\/sign-in(\?|$)/);
        });

        await test.step('with the summary and the card both failing, the card alert is the one inside the card', async () => {
          await failReads(both.page, 500, 1);
          await stubMostSold(both.page, () => failure(500, 'INTERNAL_ERROR'));
          await settledGoto(both.page, mostSoldRoutes.reports);
          await expect(reportUi(both.page).alert).toHaveCount(2);
          await expect(card.alert).toHaveCount(1);
          await expect(card.alert).toContainText(mostSoldCopy.loadFailed);
          await expect(card.retry).toBeVisible();
        });
      } finally {
        await ended.context.close();
        await both.context.close();
      }
    });
});
