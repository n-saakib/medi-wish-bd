import { AddressApi, syntheticAddress } from './addressSupport';
import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, addFromCard, cartCopy, cartStorageKey, loadWithAccountCart, openCart, seedCartProduct, signInWithCart,
  storedCart, storedQuantities, test, watchStorageWrites, webStorageText,
} from './cartSupport';
import {
  cartCheckout, cartCheckoutCopy, checkoutCopy, checkoutPath, checkoutUi, expectCheckoutError, expectPlacementResponse, failCheckout,
  fillRecipient, holdCheckout, illustrativeDeliveryFee, isDeliveryFeeRequest, isPlacementRequest, loseCheckoutAnswer, lostBody,
  openCheckoutByLink, placementResponseWhere, placementStorageKey, ready, recordCheckout, storedOrders, storedPlacement,
  syntheticRecipient, type CheckoutUi,
} from './checkoutSupport';
import { word } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';

/**
 * Ticket 25 T6 recovery specs (E2E-25-08 rows a and b, E2E-25-09): a placement whose answer is lost, a reload with the
 * stored placement id, and dependency failures with busy states. Network control lets each request reach the server
 * (or not) exactly as the case needs; a lost answer is read only by the test and never printed.
 *
 * Written test-first on 2026-12-06. Before the feature each test fails at its first positive control: `/cart` has no
 * **Checkout** link and `/checkout` answers 404.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t25', '@t25-T6', '@t25-ui', ...extra] });

/**
 * The form is locked after an unknown outcome (plan §7.2): the fields stay rendered and natively `disabled`, Place
 * order is absent or disabled, and **Try again** (beside the danger alert, not inside it) is the only enabled action.
 */
async function expectLocked(ui: CheckoutUi): Promise<void> {
  await expect(ui.alert(checkoutCopy.failed)).toBeVisible();
  await expect(ui.tryAgain).toBeEnabled();
  for (const field of ui.fields) await expect(field).toBeDisabled();
  await expect(ui.placeOrder.and(ui.main.locator(':enabled')), 'Place order is not usable').toHaveCount(0);
}

test.describe('E2E-25-08 lost answer and replay', () => {
  test('E2E-25-08a a guest reloads after a lost answer; a changed resubmission shows the already-placed Order and empties the cart',
    t6('@recovery', '@cross-24-25'), async ({ page, actors }) => {
      const writes = await watchStorageWrites(page);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Lost ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} lost`, '21.00');
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);
      const recipient = syntheticRecipient({ city: 'Dhaka' });

      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '21.00' });

      const lose = await loseCheckoutAnswer(page, isPlacementRequest);
      let lostId = '';
      let lostTracking = '';
      await test.step('the answer is lost: the form locks and Try again is the only action', async () => {
        await fillRecipient(ui, recipient);
        await ui.placeOrder.click();
        await lose.arrived();
        await expectLocked(ui);
        expect(lose.answers[0].status, 'the server created the Order').toBe(201);
        lostTracking = lostBody(lose.answers[0]).order.trackingNumber;
        lostId = calls.placements()[0].body!.placementId;
      });

      await test.step('after a reload the cart is kept, the form is empty and only the placement record is stored', async () => {
        await lose.stop();
        await page.reload();
        await ready(ui, { items: '21.00' });
        expect(await storedQuantities(page)).toEqual({ [p1.id]: 1 });
        for (const field of ui.fields) await expect(field).toHaveValue('');
        expect(await storedPlacement(page)).toEqual({ v: 1, placementId: lostId, mode: 'guest' });
        const typed = [recipient.recipientName, recipient.mobile, recipient.addressLine];
        const holdsRecipient = (text: string) => typed.some((value) => text.includes(value));
        expect(writes.some(({ value }) => holdsRecipient(value)), 'no storage write under any key held a recipient value')
          .toBe(false);
        expect(holdsRecipient(await webStorageText(page)), 'no stored value holds a recipient value').toBe(false);
        for (const write of writes.filter(({ key }) => key === placementStorageKey)) {
          expect(JSON.parse(write.value)).toEqual({ v: 1, placementId: lostId, mode: 'guest' });
        }
      });

      await test.step('a resubmission with another city conflicts and shows the stored Order without a password', async () => {
        await fillRecipient(ui, { ...recipient, city: 'Chattogram' });
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const response = await answered;
        const body = await expectCheckoutError(response, 409, 'PLACEMENT_CONFLICT');
        expect(body.trackingNumber).toBe(lostTracking);
        expect(calls.placementIds(), 'no new id is minted').toEqual([lostId]);
        expect(calls.bindings(), 'the stored id skips the binding call').toHaveLength(1);
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.trackingCode).toHaveText(lostTracking);
        await expect(ui.passwordCode).toHaveCount(0);
        await expect(ui.text(checkoutCopy.alreadyPlaced(lostTracking))).toBeVisible();
        await expect(ui.text(checkoutCopy.contactSupport)).toBeVisible();
        await expect(ui.text(checkoutCopy.cartEmptied)).toBeVisible();
        expect(storedOrders({ placementIds: [lostId] })).toHaveLength(1);
        await expect.poll(() => storedPlacement(page)).toBeNull();
        await expect.poll(async () => (await storedCart(page))?.lines.length ?? 0, 'the guest cart is emptied').toBe(0);
      });
    });

  test('E2E-25-08b an account reload after a lost answer shows the empty cart; refilled, the same id replays the Order',
    t6('@recovery', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Replay ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} replay`, '23.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
      const account = accountCartApi(api, customer);
      const lines = [{ productId: p1.id, quantity: 2 }];
      await account.seed(lines);
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);

      await signInWithCart(page, customer);
      await loadWithAccountCart(page, () => page.goto(checkoutPath));
      await ready(ui, { account: true, items: '46.00' });

      const lose = await loseCheckoutAnswer(page, isPlacementRequest);
      let lostId = '';
      let lostTracking = '';
      await test.step('the answer is lost and the page shows the locked Try again state', async () => {
        await ui.placeOrder.click();
        await lose.arrived();
        await expect(ui.alert(checkoutCopy.failed)).toBeVisible();
        await expect(ui.tryAgain).toBeVisible();
        expect(lose.answers[0].status).toBe(201);
        lostTracking = lostBody(lose.answers[0]).order.trackingNumber;
        lostId = calls.placements()[0].body!.placementId;
      });

      await test.step('a reload shows the emptied cart, sends nothing and keeps the account id untouched', async () => {
        await lose.stop();
        const writes = await watchStorageWrites(page);
        const sent = calls.placements().length;
        await loadWithAccountCart(page, () => page.reload());
        await expect(ui.main.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
        expect(calls.placements(), 'no placement request').toHaveLength(sent);
        expect(await storedPlacement(page)).toEqual({ v: 1, placementId: lostId, mode: 'account' });
        expect(writes.filter(({ key }) => key === placementStorageKey), 'no write while the session restored').toEqual([]);
      });

      await test.step('refilled with the same lines, Place order replays the same Order and keeps the re-seeded cart', async () => {
        await account.seed(lines);
        await loadWithAccountCart(page, () => page.reload());
        await ready(ui, { account: true, items: '46.00' });
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const response = await answered;
        const body = await expectPlacementResponse(response, { status: 200, guest: false });
        expect(body.order.trackingNumber).toBe(lostTracking);
        expect(calls.placementIds()).toEqual([lostId]);
        expect(storedOrders({ placementIds: [lostId] })).toHaveLength(1);
        await expect.poll(() => storedPlacement(page)).toBeNull();
        expect(await account.quantities(), 'a replay writes nothing').toEqual({ [p1.id]: 2 });
        await expect(ui.trackingCode).toHaveText(lostTracking);
        await expect(ui.continueShopping).toBeVisible();
        await expect(ui.viewCart).toHaveAttribute('href', '/cart');
      });
    });
});

test.describe('E2E-25-09 dependency failure and busy states', () => {
  test('E2E-25-09 a failed fee read blocks checkout until Try again; a double click sends one request; Try again places once',
    t6('@outage'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Outage ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} outage`, '24.00');
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);

      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);

      await test.step('while the fee cannot be read, /cart has no Total or Checkout and /checkout offers Try again', async () => {
        const fail = await failCheckout(page, isDeliveryFeeRequest);
        await openCart(page);
        await expect.poll(() => fail.failed(), 'the fee read failed').toBeGreaterThanOrEqual(1);
        const cart = cartCheckout(page);
        await expect(cart.summary).toContainText(taka('24.00'));
        // The failure line's wording is not pinned: Delivery shows, without the fee.
        await expect(cart.summary, 'the Delivery row stays with a failure line').toContainText(cartCheckoutCopy.delivery);
        await expect(cart.summary, 'no fee amount').not.toContainText(taka(illustrativeDeliveryFee));
        await expect(cart.grand, 'no Total').toHaveCount(0);
        await expect(cart.anyCheckoutLink, 'no Checkout link').toHaveCount(0);
        await openStorefront(page, checkoutPath);
        await expect(ui.heading).toBeVisible();
        // Try again sits beside the danger alert, not inside it (as `CartView.tsx`).
        await expect(ui.alerts.first(), 'the fee failure alert').toBeVisible();
        await expect(ui.tryAgain).toBeEnabled();
        await expect(ui.placeOrder.and(ui.main.locator(':enabled'))).toHaveCount(0);
        await fail.stop();
        await ui.tryAgain.click();
        await ready(ui, { items: '24.00' });
      });

      const hold = await holdCheckout(page, isPlacementRequest);
      const recipient = syntheticRecipient();
      await test.step('a double click sends one held request and shows the busy button', async () => {
        await fillRecipient(ui, recipient);
        await ui.placeOrder.dblclick();
        await hold.arrived();
        await expect(ui.placeOrder).toBeDisabled();
        await expect(ui.placeOrder).toHaveAttribute('aria-busy', 'true');
        await page.waitForTimeout(500);
        expect(hold.held(), 'exactly one placement request').toBe(1);
      });

      await test.step('a network error keeps the values, locks the form and writes no Order', async () => {
        hold.release(true);
        await expectLocked(ui);
        await expect(ui.name).toHaveValue(recipient.recipientName);
        await expect(ui.mobile).toHaveValue(recipient.mobile);
        await expect(ui.address).toHaveValue(recipient.addressLine);
        await expect(ui.city).toHaveValue(recipient.city);
        await expect.poll(() => calls.placements().length).toBe(1);
        expect(storedOrders({ placementIds: [calls.placements()[0].body!.placementId] })).toEqual([]);
      });

      await test.step('Try again resends the same body once and places one Order', async () => {
        await hold.stop();
        const answered = placementResponseWhere(page);
        await ui.tryAgain.click();
        await expectPlacementResponse(await answered, { status: 201, guest: true });
        const placements = calls.placements();
        expect(placements).toHaveLength(2);
        expect(placements[1].postData, 'an identical body').toBe(placements[0].postData);
        expect(calls.placementIds()).toHaveLength(1);
        expect(calls.bindings(), 'one guest-binding call').toHaveLength(1);
        expect(storedOrders({ placementIds: [placements[0].body!.placementId] })).toHaveLength(1);
        await expect(ui.placedHeading).toBeVisible();
        expect(await page.evaluate((key) => sessionStorage.getItem(key), cartStorageKey) ?? '').not.toContain(p1.id);
      });
    });
});
