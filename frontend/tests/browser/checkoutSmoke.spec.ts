import { randomUUID } from 'node:crypto';
import { createCategory, expect, token } from './catalogSupport';
import { addFromCard, openCart, seedCartProduct, test } from './cartSupport';
import {
  checkoutRoutes, checkoutTotal, checkoutUi, expectCheckoutError, expectPlacementResponse, fillRecipient,
  openCheckoutByLink, placementResponseWhere, ready, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';

/**
 * Ticket 25 T7 smoke (E2E-25-11): one guest COD Order end to end, and the account placement route refusing a caller
 * without a Bearer token with the bounded `401`. The body runs in under 30 s after seeding.
 *
 * Written test-first on 2026-12-06. Before the feature the test fails at its first positive control: `/cart` has no
 * **Checkout** link.
 */
test.describe('E2E-25-11 smoke', () => {
  test('E2E-25-11 a guest places one COD Order; the account route refuses a caller without a token',
    { tag: ['@t25', '@t25-T7', '@smoke'] }, async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Smoke ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} smoke`, '33.00');
      const ui = checkoutUi(page);
      const started = Date.now();

      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '33.00' });
      await fillRecipient(ui, syntheticRecipient());
      const answered = placementResponseWhere(page);
      await ui.placeOrder.click();
      const body = await expectPlacementResponse(await answered, { status: 201, guest: true });
      await expect(ui.trackingCode).toHaveText(body.order.trackingNumber);
      await expect(ui.passwordCode).toHaveText(body.guestPassword!);
      expect(storedOrders({ trackingNumbers: [body.order.trackingNumber] })).toHaveLength(1);

      const refused = await api.post(checkoutRoutes.accountOrders, {
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: p1.id, quantity: 1 }],
          address: syntheticRecipient(), expectedTotal: checkoutTotal('33.00'),
        }),
      });
      const error = await expectCheckoutError(refused, 401, 'AUTHENTICATION_REQUIRED');
      expect(error.message).toBe('Authentication is required.');
      expect(Date.now() - started, 'the smoke body runs in under 30 s').toBeLessThan(30_000);
    });
});
