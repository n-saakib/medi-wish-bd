import {
  closeAccountLink, closeInPage, closureRoutes, closureUi, countClosureCalls, expectCheckoutClosing,
  expectClosureView, reopenClosure,
} from './accountClosureSupport';
import { recordPage } from './accountRecoverySupport';
import { accountCartApi, test, waitForHydration } from './cartSupport';
import { expect } from './catalogSupport';
import { recordCheckout } from './checkoutSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { historyUi } from './orderHistorySupport';
import { settledGoto } from './dispatchSupport';
import { registerThroughApi, signIn } from './support';

/**
 * Ticket 46 T7 smoke (E2E-46-20), part of the post-merge Sanity set with N-46-01 and `npm run probe` (e2e plan section
 * 11): a fresh Customer with one open COD Order and one saved cart line requests closure in the browser and reloads (the
 * closing warning with one open item), opens `/checkout` directly (the closing message, Place order disabled, no
 * placement request) and finds the Order in the Orders list. The duration is attached, not asserted.
 *
 * Written test-first on 2026-12-16. Before the feature it fails at its first positive control: `/account` has no
 * **Close account** link.
 */
test('E2E-46-20 a Customer requests closure, reloads and finds checkout blocked while the Order stays listed',
  { tag: ['@t46', '@t46-T7', '@smoke', '@cross-25-46'] }, async ({ page, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const products = await seedReviewProducts(await actors('admin'), 'Closure smoke');
    const k = await registerThroughApi(api);
    const order = await plainOrder(api, k, products);
    await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 1 }]);
    const ui = closureUi(page);
    const calls = recordPage(page);
    const checkout = recordCheckout(page);
    try {
      await test.step('K signs in, follows Close account, enters the password and requests closure', async () => {
        await signIn(page, k.username, k.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await closeAccountLink(page).click();
        await expect(page).toHaveURL(closureRoutes.page);
        await expect(ui.heading).toBeVisible();
        await waitForHydration(ui.password);
        await expectClosureView(await closeInPage(page, k.password), { state: 'CLOSURE_REQUESTED', openItems: 1 });
        await expect(ui.requested(1)).toBeVisible();
      });

      await test.step('after a reload the closing warning shows one open item', async () => {
        await reopenClosure(page);
        await expect(ui.requested(1)).toBeVisible();
        await expect(ui.password).toHaveCount(0);
        await expect(ui.viewOpen).toBeVisible();
      });

      await test.step('/checkout opened directly says the account is closing and sends no placement', async () => {
        await expectCheckoutClosing(page);
        expect(checkout.placements(), 'no placement request').toHaveLength(0);
      });

      await test.step('the Orders list still shows the Order', async () => {
        await settledGoto(page, closureRoutes.orders);
        await expect(historyUi(page).rows).toHaveCount(1);
        expect(await historyUi(page).trackingNumbers()).toEqual([order.trackingNumber]);
        await calls.settled();
        expect(countClosureCalls(calls.calls, 'POST'), 'one closure request').toBe(1);
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
    }
  });
