import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, signInWithCart, test } from './cartSupport';
import { placeAccountOrderThroughApi, syntheticRecipient } from './checkoutSupport';
import {
  detailResponseWhere, detailUi, expectHistoryResponse, historyUi, openOrdersFromAccount, orderHistoryRoutes,
} from './orderHistorySupport';
import { expectError } from './profileSupport';
import { word } from './searchSupport';
import { taka } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 33 T7 smoke (E2E-33-20): a signed-in Customer opens **My orders** and one Order's details; the list route
 * refuses a caller without a Bearer token with the bounded `401`. The body's duration is recorded as an annotation,
 * not asserted.
 *
 * Written test-first on 2026-12-07. Before the feature the test fails at its first positive control: `/account` has no
 * **My orders** link.
 */
test.describe('E2E-33-20 smoke', () => {
  test('E2E-33-20 a Customer opens My orders and an Order\'s details; the list refuses a caller without a token',
    { tag: ['@t33', '@t33-T7', '@smoke'] }, async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Smoke ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} smoke`, '33.00');
      const k = await registerThroughApi(api);
      const placed = await placeAccountOrderThroughApi(api, k, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
      const { trackingNumber, summary } = placed.order;
      const history = historyUi(page);
      const details = detailUi(page);
      const started = Date.now();

      await signInWithCart(page, k);
      const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      expect(listed.items.map((item) => item.trackingNumber), 'the one Order is listed').toEqual([trackingNumber]);
      await expect(history.rowLink(trackingNumber)).toBeVisible();
      await expect(history.row(trackingNumber)).toContainText(taka(summary.total));

      const opened = detailResponseWhere(page);
      await history.rowLink(trackingNumber).click();
      await expect(page).toHaveURL(orderHistoryRoutes.detailPage(listed.items[0].id));
      expect((await opened).status(), 'the detail read').toBe(200);
      await expect(details.trackingHeading(trackingNumber)).toBeVisible();
      await expect(details.totals).toContainText(taka(summary.total));

      const refused = await api.get(`${apiUrl}${orderHistoryRoutes.list}`);
      expect(refused.status(), 'an anonymous history read is refused').toBe(401);
      await expectError(refused, 401, 'AUTHENTICATION_REQUIRED');
      test.info().annotations.push({ type: 'smoke body duration (ms)', description: String(Date.now() - started) });
    });
});
