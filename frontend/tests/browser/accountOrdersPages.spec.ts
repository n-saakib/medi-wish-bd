import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { AddressApi, addressEdit, syntheticAddress } from './addressSupport';
import { createCategory, expect, getProduct, token, updateProduct } from './catalogSupport';
import {
  accountCartApi, addFromCard, deactivateProduct, loadWithAccountCart, openCart, repriceProduct, seedCartProduct,
  signInWithCart, summaryRow, test,
} from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, illustrativeDeliveryFee, openCheckoutByLink,
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, placementResponseWhere, ready, recipientOf,
  seedDiscountedProduct, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { cancelUi } from './cancellationSupport';
import { expectTracker } from './deliveryOutcomeSupport';
import { allDiscounts, discountApi } from './discountSupport';
import {
  detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyApi, historyPageSize,
  historyResponseWhere, historyUi, openOrdersFromAccount, orderHistoryCopy, orderHistoryRoutes, orderSnapshot,
  seedAccountOrders, type CustomerOrderStatus, type OrderSnapshot,
} from './orderHistorySupport';
import { guestPromptLink, guestTrackingCopy, guestTrackingRoutes } from './guestTrackingSupport';
import { ProfileApi, syntheticFullName, syntheticMobile, urlScanText } from './profileSupport';
import { word } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { register, registerThroughApi, syntheticCustomer } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 33 T5 page specs (E2E-33-01…03): the signed-in Order history and Order details against the real jar,
 * PostgreSQL and the built Next server. Each test creates its own Products, Customers and Orders; no Tracking Number,
 * Order id, password or recipient is written to a title or log, and assertion messages name the step.
 *
 * Written test-first on 2026-12-07. Before the feature each test fails at its first positive control: `/account` has
 * no **My orders** link and `/account/orders` answers 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t33', '@t33-T5', ...extra] });

/** My orders shows "Ordered as a guest? **Track it here**" with the link to `/track` (Ticket 30 plan §7.4). */
async function expectGuestPrompt(page: Page): Promise<void> {
  await expect(historyUi(page).main, 'the guest prompt line (Ticket 30)').toContainText(guestTrackingCopy.guestPrompt);
  await expect(guestPromptLink(page)).toHaveAttribute('href', guestTrackingRoutes.formPage);
}

test.describe('E2E-33-01 history holds only signed-in Orders', () => {
  test('E2E-33-01 I1: the history holds only Orders placed while signed in, across a later registration with the guest mobile',
    t5('@cross-02-33', '@cross-25-33'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `History ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} history`, '21.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const mobile = syntheticMobile();
      const customer = { ...syntheticCustomer(), mobile };
      const recorded = recordPage(page);
      const ui = checkoutUi(page);
      const history = historyUi(page);
      const details = detailUi(page);
      const pageTexts: string[] = [];
      const keepPageText = async () => { pageTexts.push(await page.locator('body').innerText()); };

      let g1 = '';
      let g1Snapshot: OrderSnapshot[] = [];
      await test.step('step 1: a guest places G1 with recipient mobile M; the guest view has no My orders link', async () => {
        await openStorefront(page, `/categories/${category.id}`);
        await addFromCard(storefront(page).card(p.name), p.name);
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(ui, { items: '21.00' });
        await fillRecipient(ui, syntheticRecipient({ mobile }));
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        g1 = (await expectPlacementResponse(await answered, { status: 201, guest: true })).order.trackingNumber;
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.myOrders, 'the guest Order placed view has no My orders link (E2E-25-01)').toHaveCount(0);
        g1Snapshot = orderSnapshot([g1]);
        expect(g1Snapshot).toHaveLength(1);
        expect(g1Snapshot[0].customerUsername, 'G1 is a guest Order').toBeNull();
      });

      let callsFrom = 0;
      let urlsFrom = 0;
      await test.step('step 2: K registers with M; My orders shows the empty state after a 200 with no Orders', async () => {
        await recorded.settled();
        callsFrom = recorded.calls.length;
        urlsFrom = recorded.urls.length;
        await register(page, customer);
        const body = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        expect(body.totalItems, 'K has no Orders yet').toBe(0);
        expect(body.items).toEqual([]);
        await expect(history.heading).toBeVisible();
        await expect(history.empty).toBeVisible();
        await expect(history.startShopping).toHaveAttribute('href', '/');
        await expect(history.rows).toHaveCount(0);
        await expect(history.pager).toHaveCount(0);
        await expectGuestPrompt(page);
        await keepPageText();
      });

      let a1 = '';
      await test.step('step 3: K places A1 in the browser and follows My orders from the Order placed view', async () => {
        await loadWithAccountCart(page, () => openStorefront(page, `/categories/${category.id}`));
        await addFromCard(storefront(page).card(p.name), p.name);
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(ui, { account: true, items: '21.00' });
        await fillRecipient(ui, syntheticRecipient());
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        a1 = (await expectPlacementResponse(await answered, { status: 201, guest: false })).order.trackingNumber;
        await expect(ui.placedHeading).toBeVisible();
        const listed = historyResponseWhere(page);
        await ui.myOrders.click();
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        await expectHistoryResponse(await listed, { page: 0 });
        await expect(history.rowLink(a1), 'A1 is listed').toBeVisible();
        await expectGuestPrompt(page);
        await keepPageText();
      });

      let g2 = '';
      let g2Snapshot: OrderSnapshot[] = [];
      let a2 = '';
      await test.step('step 4: a signed-out context places guest G2 with M; K places A2 through the API', async () => {
        g2 = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient({ mobile }))).trackingNumber;
        g2Snapshot = orderSnapshot([g2]);
        expect(g2Snapshot[0].customerUsername, 'G2 is a guest Order').toBeNull();
        a2 = (await placeAccountOrderThroughApi(api, customer, lines, syntheticRecipient())).order.trackingNumber;
      });

      await test.step('step 5: the reloaded list shows A2 then A1 only; A1 details survive a reload; Back returns', async () => {
        const listed = historyResponseWhere(page);
        await page.reload();
        const body = await expectHistoryResponse(await listed, { page: 0 });
        expect(body.totalItems, 'two account Orders').toBe(2);
        expect(body.items.map((item) => item.trackingNumber), 'exactly A2 then A1').toEqual([a2, a1]);
        await expect.poll(() => history.trackingNumbers(), 'the rows are A2 then A1').toEqual([a2, a1]);
        await expect(history.pager, 'no pager for two Orders').toHaveCount(0);
        await keepPageText();
        const a1Id = orderIdOf(a1);
        expect(body.items[1].id === a1Id, 'the list carries A1\'s Order id').toBe(true);

        const opened = detailResponseWhere(page);
        await history.rowLink(a1).click();
        await expect(page).toHaveURL(orderHistoryRoutes.detailPage(a1Id));
        expect((await opened).status(), 'the detail read').toBe(200);
        await expect(details.trackingHeading(a1)).toBeVisible();
        await keepPageText();
        const detailText = await details.main.innerText();
        const reread = detailResponseWhere(page);
        await page.reload();
        expect((await reread).status(), 'the detail read after the reload').toBe(200);
        await expect(page).toHaveURL(orderHistoryRoutes.detailPage(a1Id));
        await expect(details.trackingHeading(a1)).toBeVisible();
        expect(await details.main.innerText() === detailText, 'the details are unchanged after the reload').toBe(true);
        await keepPageText();
        await page.goBack();
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        await expect(history.rowLink(a1)).toBeVisible();
      });

      await test.step('step 6: a tampered details URL shows Order not found after a 404, before and after a reload', async () => {
        const unknown = orderHistoryRoutes.detailPage(randomUUID());
        for (const [load, when] of [[() => page.goto(unknown), 'opened'], [() => page.reload(), 'reloaded']] as const) {
          const answered = detailResponseWhere(page);
          await load();
          expect((await answered).status(), `the detail read answers 404 (${when})`).toBe(404);
          await expect(details.notFoundHeading).toBeVisible();
          await expect(details.notFoundHeading, `the not-found heading has focus (${when})`).toBeFocused();
          await expect(details.notFoundText).toBeVisible();
          await expect(details.backLink).toHaveAttribute('href', orderHistoryRoutes.listPage);
          await keepPageText();
        }
      });

      await test.step('no guest Order reaches K; the guest rows are unchanged and K owns exactly A1 and A2', async () => {
        await recorded.settled();
        const surfaces = (calls: typeof recorded.calls, urls: string[]) => [
          ...calls.map((call) => call.text),
          ...calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
          ...urls.map(urlScanText),
        ];
        const afterRegistration = [...surfaces(recorded.calls.slice(callsFrom), recorded.urls.slice(urlsFrom)), ...pageTexts];
        expect(afterRegistration.some((text) => text.includes(a1)), 'positive control: A1 was recorded').toBe(true);
        expect(afterRegistration.some((text) => text.includes(g1)), 'G1 appears in nothing after registration').toBe(false);
        const wholeRun = [...surfaces(recorded.calls, recorded.urls), ...pageTexts];
        expect(wholeRun.some((text) => text.includes(g2)), 'G2 appears nowhere in the run').toBe(false);
        expectSame(orderSnapshot([g1]), g1Snapshot, 'G1 is unchanged');
        expectSame(orderSnapshot([g2]), g2Snapshot, 'G2 is unchanged');
        expect(storedOrders({ customer: customer.username }).map((order) => order.trackingNumber).sort(), 'K owns A1 and A2')
          .toEqual([a1, a2].sort());
      });
    });
});

test.describe('E2E-33-02 pagination', () => {
  test('E2E-33-02 23 Orders page as 20 and 3 with Previous and Next; focus stays in the pager; a reload shows page 1',
    t5('@cross-25-33'), async ({ page, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Pages ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} paged`, '11.00');
      const k = await registerThroughApi(api);
      const l = await registerThroughApi(api);
      const seeded = await seedAccountOrders(api, k, historyPageSize + 3, p);
      const [lOrder] = await seedAccountOrders(api, l, 1, p);
      const kHistory = historyApi(ProfileApi.forUser(api, k));
      const page0 = await expectHistoryResponse(await kHistory.list('?page=0'), { page: 0 });
      const page1 = await expectHistoryResponse(await kHistory.list('?page=1'), { page: 1 });
      expect(page0.totalItems, 'K has 23 Orders').toBe(historyPageSize + 3);
      const first = page0.items.map((item) => item.trackingNumber);
      const second = page1.items.map((item) => item.trackingNumber);
      expect([first.length, second.length], 'pages of 20 and 3').toEqual([historyPageSize, 3]);
      expect([...first, ...second].sort(), 'the pages hold exactly the seeded Orders').toEqual([...seeded].sort());
      const recorded = recordPage(page);
      const history = historyUi(page);
      const shown: string[] = [];
      const showsPage = async (numbers: string[], status: string) => {
        await expect.poll(() => history.trackingNumbers(), `the rows of ${status}`).toEqual(numbers);
        await expect(history.pageStatus).toHaveText(status);
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        shown.push(await history.main.innerText());
      };

      await signInWithCart(page, k);
      await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });

      await test.step('page 1 shows the newest 20 in the API order with Previous disabled', async () => {
        await showsPage(first, orderHistoryCopy.pageStatus(1, 2));
        await expect(history.previous).toBeDisabled();
        await expect(history.next).toBeEnabled();
      });

      await test.step('Next shows the remaining 3 on the same URL; Next is disabled and focus moves to Previous', async () => {
        const answered = historyResponseWhere(page);
        await history.next.click();
        await expectHistoryResponse(await answered, { page: 1 });
        await showsPage(second, orderHistoryCopy.pageStatus(2, 2));
        await expect(history.next).toBeDisabled();
        await expect(history.previous, 'focus stays in the pager (usePagerFocus)').toBeFocused();
      });

      await test.step('Previous shows page 1 again', async () => {
        await history.previous.click();
        await showsPage(first, orderHistoryCopy.pageStatus(1, 2));
      });

      await test.step('Next, then a reload, shows page 1 (the page is component state, D13)', async () => {
        await history.next.click();
        await showsPage(second, orderHistoryCopy.pageStatus(2, 2));
        const listed = historyResponseWhere(page);
        await page.reload();
        await expectHistoryResponse(await listed, { page: 0 });
        await showsPage(first, orderHistoryCopy.pageStatus(1, 2));
      });

      await recorded.settled();
      const queries = new Set(recorded.calls.filter((call) => call.method === 'GET' && call.status !== 401
        && call.path === orderHistoryRoutes.list).map((call) => call.query));
      expect([...queries].sort(), 'the history requests carry only ?page=0 and ?page=1').toEqual(['?page=0', '?page=1']);
      expect(shown.some((text) => text.includes(lOrder)), 'L\'s Order appears on no page').toBe(false);
    });
});

test.describe('E2E-33-03 details keep the original snapshot', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-33-03 details show the placed lines, totals and delivery snapshot after catalog, Discount and address changes',
    t5('@cross-12-33', '@cross-14-33', '@cross-16-33', '@cross-25-33'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Snapshot ${token()}`);
      const { product: a, discountId } = await seedDiscountedProduct(admin, category.id, `${word()} Cetrizol`);
      const b = await seedCartProduct(admin, category.id, `${word()} Strips`, '135.00', null, { saleUnit: 'Box of 10 strips' });
      const book = await AddressApi.register(api);
      const k = book.user;
      const s = syntheticAddress({ isDefault: true });
      expect((await book.create(s)).status(), 'the saved address S').toBe(201);
      await accountCartApi(api, k).seed([{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }]);
      const ui = checkoutUi(page);
      const history = historyUi(page);
      const details = detailUi(page);

      await signInWithCart(page, k);
      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
        .toBe('America/Los_Angeles');
      let trackingNumber = '';
      let placedAt = '';
      await test.step('step 1: K places A × 2 and B × 1 to S in the browser', async () => {
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items: '189.00' });
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
        trackingNumber = placed.order.trackingNumber;
        placedAt = placed.order.placedAt;
        await expect(ui.placedHeading).toBeVisible();
      });
      const [stored] = storedOrders({ trackingNumbers: [trackingNumber] });
      expect(stored, 'the Order was delivered to S').toMatchObject(recipientOf(s));
      const renamed = `${a.name} renamed`;
      const edited = { recipientName: syntheticFullName(), mobile: syntheticMobile(), addressLine: `Edited ${word()}, Road 3` };

      await test.step('step 2: the Admin reprices and renames A, ends its Discount and deactivates B; K edits S', async () => {
        await repriceProduct(admin, a.id, '50.00', '60.00');
        await updateProduct(admin, await getProduct(admin, a.id), { name: renamed });
        const discount = (await allDiscounts(admin, 'ACTIVE')).find((item) => item.id === discountId);
        expect(discount, 'A\'s Discount is active').toBeDefined();
        await discountApi(admin).end(discount!);
        await deactivateProduct(admin, b.id);
        const saved = (await book.book()).items.find((item) => item.id === s.id)!;
        expect((await book.update(s.id, addressEdit(saved, edited))).status(), 'K edits S').toBe(200);
      });

      await test.step('step 3: the details show the original snapshot in Dhaka time; the disclosure opens to S as placed', async () => {
        const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        const item = listed.items.find((entry) => entry.trackingNumber === trackingNumber);
        expect(item, 'the Order is listed').toBeDefined();
        await expect(history.row(trackingNumber)).toContainText(taka(stored.originalTotal));
        await expect(history.row(trackingNumber)).toContainText(orderHistoryCopy.statusPlaced);
        const opened = detailResponseWhere(page);
        await history.rowLink(trackingNumber).click();
        await expect(page).toHaveURL(orderHistoryRoutes.detailPage(item!.id));
        const detail = await expectDetailResponse(await opened, stored, { id: item!.id, placedAt });
        expect(detail.summary.saving, 'saving is the stored saving').toBe(stored.savingTotal);
        expect(Number(detail.summary.saving), 'the Order had a saving').toBeGreaterThan(0);
        expect(orderSnapshot([trackingNumber])[0], 'the stored Order is unchanged').toMatchObject(recipientOf(s));

        await expect(details.trackingHeading(trackingNumber)).toBeVisible();
        // Dhaka is 13–14 hours ahead of Los Angeles, so the Dhaka text cannot equal the Los Angeles one.
        await expect(details.dateLine).toHaveText(orderHistoryCopy.placedLine(formatDateTime(placedAt)));
        await expect(details.chip).toHaveText(orderHistoryCopy.statusPlaced);
        await expect(details.lines).toHaveCount(stored.lines.length);
        for (const line of stored.lines) {
          const row = details.line(line.name);
          await expect(row).toContainText(orderHistoryCopy.lineMeta(line.saleUnit, line.quantity, taka(line.unitPrice)));
          await expect(row).toContainText(taka(line.lineTotal));
        }
        await expect(details.line(a.name)).toContainText(orderHistoryCopy.lineMeta(a.saleUnit, 2, taka('27.00')));
        await expect(details.main, 'the original name, not the rename').not.toContainText(renamed);
        await expect(details.totals).toHaveText(summaryRow(orderHistoryCopy.delivery, illustrativeDeliveryFee));
        await expect(details.totals).toHaveText(summaryRow(orderHistoryCopy.total, stored.originalTotal));

        await expect(details.disclosureSummary).toHaveText(orderHistoryCopy.deliveryAndHistory);
        expect(await details.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'closed on arrival')
          .toBe(false);
        await expect(details.disclosure.getByText(s.addressLine, { exact: false })).toBeHidden();
        await details.disclosureSummary.click();
        expect(await details.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened').toBe(true);
        await expect(details.disclosure).toContainText(`${s.recipientName} · ${s.mobile}`);
        await expect(details.disclosure).toContainText(`${s.addressLine}, ${s.city}`);
        for (const value of Object.values(edited)) await expect(details.disclosure).not.toContainText(value);
        await expect(details.disclosure).toContainText(orderHistoryCopy.placedEvent);
        await expect(details.placedTime).toHaveAttribute('datetime', placedAt);
        await expect(details.disclosure).toContainText(formatDateTime(placedAt));
      });

      await test.step('the details offer only Ticket 38\'s Cancel order, no saving row and the read-only Ticket 41 tracker; the list row agrees', async () => {
        // A Placed Order under the default cutoff is SELF_SERVICE (Ticket 38): Cancel order is the details' only button.
        await expect(details.main.getByRole('button'), 'only Cancel order on the details').toHaveCount(1);
        await expect(cancelUi(page).action).toBeVisible();
        await expect(details.main).not.toContainText(/refund|payment|originally ৳/i);
        await expectTracker(page, stored.status as CustomerOrderStatus);
        await expect(details.totals).not.toContainText(/save/i);
        await details.backLink.click();
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        await expect(history.row(trackingNumber)).toContainText(taka(stored.originalTotal));
        await expect(history.row(trackingNumber)).toContainText(orderHistoryCopy.statusPlaced);
      });
    });
});
