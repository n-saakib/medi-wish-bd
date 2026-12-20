import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { AddressApi, storedAddressChanges, storedAddressState, syntheticAddress } from './addressSupport';
import { expectFieldError } from './accountRecoverySupport';
import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, accountCartUi, addFromCard, addFromProductPage, cardCart, cartCopy, cartPath, cartUi, deactivateProduct,
  expectHeaderCount, horizontalOverflow, loadWithAccountCart, openCart, productCart, repriceProduct, seedCartProduct, signInWithCart,
  storedAccountCart, storedCart, storedQuantities, summaryRow, test, writeStoredCart,
} from './cartSupport';
import {
  bindingCookieName, cartCheckout, checkoutCopy, checkoutPath, checkoutRoutes, checkoutTotal, checkoutUi,
  expectCartCheckout, expectCheckoutError, expectPlacementResponse, fillRecipient, illustrativeDeliveryFee,
  openCheckoutByLink, orderRowFingerprint, placementBodyOf, placementResponseWhere, pressSaveAddress, ready,
  recipientOf, recordCheckout, secretForms, seedDiscountedProduct, storedOrders, storedPlacement, syntheticRecipient,
  tablesContaining, type CheckoutUi, type Recipient,
} from './checkoutSupport';
import { pinGuestEmailOptionOff } from './guestPasswordEmailSupport';
import { mainTrackingLinks } from './guestTrackingSupport';
import { setAccountState } from './profileSupport';
import { escaped, word } from './searchSupport';
import { lowerUuid, openStorefront, storefront, taka } from './storefrontSupport';
import { registerThroughApi, signInStaff } from './support';
import { accessTokenLifetimeMs, apiUrl, grantRole } from './testApi';

/**
 * Ticket 25 T5/T6 page specs (E2E-25-01…07, 13): guest and account COD checkout on `/checkout` against the real jar,
 * PostgreSQL and the built Next server. Each test creates its own Products, Customer and addresses (names start with a
 * `word()`); no Tracking Number, password, recipient or request body is written to a title or log. Access tokens live
 * 10 seconds, so no test counts raw requests: `recordCheckout` leaves the `401` attempts out.
 *
 * Written test-first on 2026-12-06. Before the feature each test fails at its first positive control: `/cart` has no
 * Delivery, Total or **Checkout** link, and `/checkout` answers 404 (no Checkout heading).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t25', '@t25-T5', '@t25-ui', ...extra] });
const t6 = (...extra: string[]) => ({ tag: ['@t25', '@t25-T6', '@t25-ui', ...extra] });

// Ticket 32: these cases enumerate the guest checkout fields, so the guest email option is off for the whole file.
pinGuestEmailOptionOff(test);

/** Presses **Place order** and returns the first answered (not `401`) placement response. */
async function placeOrder(page: Page, ui: CheckoutUi) {
  const answered = placementResponseWhere(page);
  await ui.placeOrder.click();
  return answered;
}

/** The recipient values and line ids that must never come back in a placement response. */
function privateValues(recipient: Recipient, ids: string[]): string[] {
  return [recipient.recipientName, recipient.mobile, recipient.addressLine, ...ids];
}

/**
 * The saved-address radio of `addressLine` (unique per fixture). Its name is `{label} · {addressLine}`, or the line
 * alone without a label (plan §7.2); the recipient name is not part of it.
 */
function addressRadio(ui: CheckoutUi, addressLine: string) {
  return ui.main.getByRole('radio', { name: new RegExp(escaped(addressLine)) });
}

/** Presses `key` on the focused radio group until `target` is checked (at most `limit` presses). */
async function arrowTo(page: Page, target: ReturnType<typeof addressRadio>, key: 'ArrowDown' | 'ArrowUp', limit = 4) {
  for (let presses = 0; presses < limit && !await target.isChecked(); presses += 1) await page.keyboard.press(key);
  await expect(target).toBeChecked();
  await expect(target).toBeFocused();
}

test.describe('E2E-25-01 guest checkout', () => {
  test('E2E-25-01 a guest places a COD Order, sees the Tracking Number and one-time password, and a deliberate repeat is a new Order',
    t5('@cross-23-25', '@cross-16-25'), async ({ page, actors, context }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Checkout ${token()}`);
      const { product: a, discountId } = await seedDiscountedProduct(admin, category.id, `${word()} Cetrizol`);
      const b = await seedCartProduct(admin, category.id, `${word()} Amoxil`, '135.00', null, { saleUnit: 'Box of 10 strips' });
      const items = '189.00';
      const total = checkoutTotal(items);
      expect(total, 'items 189.00 + the illustrative fee').toBe('206.25');
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);
      const recipient = syntheticRecipient();
      const lines = [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }];

      const fillCart = async () => {
        await openStorefront(page, `/categories/${category.id}`);
        const card = storefront(page).card(a.name);
        await addFromCard(card, a.name);
        await cardCart(card, a.name).increase.click();
        await expect.poll(() => cardCart(card, a.name).count()).toBe(2);
        await openStorefront(page, `/products/${b.id}`);
        await addFromProductPage(page, b.name, 1);
        await expect(productCart(page, b.name).message(cartCopy.added)).toBeVisible();
        await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 2, [b.id]: 1 });
      };

      await test.step('/cart and /checkout show the items total, the fixed Delivery Fee and items + fee', async () => {
        await fillCart();
        await openCart(page);
        await expectCartCheckout(page, items);
        await openCheckoutByLink(page);
        await ready(ui, { items });
        await expect(ui.summary).toHaveText(summaryRow(checkoutCopy.youSave, '6.00'));
        await expect(ui.summary).toHaveText(summaryRow(checkoutCopy.deliveryFee, illustrativeDeliveryFee));
        await expect(ui.summary).toHaveText(summaryRow(checkoutCopy.total, total));
        await expect(ui.cashOnDelivery).toBeVisible();
        await expect(ui.signInLink).toHaveAttribute('href', '/sign-in');
        await expect(ui.radios, 'a guest has no saved-address choice').toHaveCount(0);
      });

      let first!: { trackingNumber: string; password: string; placementId: string };
      await test.step('Place order binds once, places once and answers 201 with the password and nothing private', async () => {
        await fillRecipient(ui, recipient);
        const response = await placeOrder(page, ui);
        const body = await expectPlacementResponse(response, { status: 201, guest: true, absent: privateValues(recipient, [a.id, b.id]) });
        expect(calls.bindings(), 'exactly one guest-binding call').toHaveLength(1);
        expect(calls.bindings()[0].status).toBe(204);
        expect(calls.placements(), 'exactly one placement request').toHaveLength(1);
        const sent = placementBodyOf(response.request())!;
        expect(sent).toEqual({ placementId: sent.placementId, paymentMethod: 'COD', lines, address: recipient, expectedTotal: total });
        expect(sent.placementId).toMatch(lowerUuid);
        expect(body.order.summary).toEqual({ items, saving: '6.00', deliveryFee: illustrativeDeliveryFee, total });
        first = { trackingNumber: body.order.trackingNumber, password: body.guestPassword!, placementId: sent.placementId };
      });

      await test.step('the Order placed view shows the total, the Tracking Number and the password once', async () => {
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.text(checkoutCopy.payOnDelivery(taka(total)))).toBeVisible();
        await expect(ui.text(checkoutCopy.saveTheseTitle)).toBeVisible();
        await expect(ui.text(checkoutCopy.shownOnce)).toBeVisible();
        await expect(ui.trackingCode).toHaveText(first.trackingNumber);
        await expect(ui.passwordCode).toHaveText(first.password);
        await expect(ui.myOrders, 'no My orders link (Ticket 33)').toHaveCount(0);
        await expect(mainTrackingLinks(page), 'no tracking link on the guest view (Ticket 30 plan 3.3)').toHaveCount(0);
        await expectHeaderCount(page, 0);
        await expect.poll(async () => (await storedCart(page))?.lines.length ?? 0, 'the tab cart is emptied').toBe(0);
        await expect.poll(() => storedPlacement(page), 'the placement record is cleared').toBeNull();
      });

      await test.step('one guest Order with a hashed binding, an Argon2 verifier and the Product snapshots', async () => {
        const [order, ...others] = storedOrders({ trackingNumbers: [first.trackingNumber] });
        expect(others).toEqual([]);
        expect(order).toMatchObject({
          status: 'PLACED', paymentMethod: 'COD', customerUsername: null, hasVerifier: true, argon2idVerifier: true,
          placementId: first.placementId, hasFingerprint: true, ...recipient, itemsTotal: items, savingTotal: '6.00',
          deliveryFee: illustrativeDeliveryFee, originalTotal: total, outbox: 1,
        });
        expect(order.guestBindingHash).toMatch(/^[0-9a-f]{64}$/i);
        expect(order.lines).toEqual([
          {
            lineNumber: 1, itemType: 'PRODUCT', itemId: a.id, name: a.name, genericName: a.genericName, saleUnit: a.saleUnit,
            requireValidation: a.requireValidation, quantity: 2, sellingPrice: '30.00', mrp: '45.00', unitPrice: '27.00',
            unitSaving: '3.00', discountId, discountTargetType: 'PRODUCT', discountKind: 'PERCENTAGE', discountValue: '10.00',
            lineTotal: '54.00',
          },
          {
            lineNumber: 2, itemType: 'PRODUCT', itemId: b.id, name: b.name, genericName: b.genericName, saleUnit: b.saleUnit,
            requireValidation: b.requireValidation, quantity: 1, sellingPrice: '135.00', mrp: null, unitPrice: '135.00',
            unitSaving: '0.00', discountId: null, discountTargetType: null, discountKind: null, discountValue: null,
            lineTotal: '135.00',
          },
        ]);
      });

      await test.step('the binding cookie is HttpOnly, Lax, scoped to /api/checkout and ends with the browser session', async () => {
        const cookie = (await context.cookies(apiUrl + checkoutRoutes.guestOrders)).find(({ name }) => name === bindingCookieName);
        expect(cookie, 'the binding cookie').toBeDefined();
        expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/api/checkout', expires: -1 });
        expect(await page.evaluate(() => document.cookie)).not.toContain(bindingCookieName);
        const [order] = storedOrders({ trackingNumbers: [first.trackingNumber] });
        expect(order.guestBindingHash!.toLowerCase(), 'only a hash of the cookie is stored').not.toBe(cookie!.value.toLowerCase());
        expect(tablesContaining([...secretForms(first.password), cookie!.value]), 'no table holds the password or cookie')
          .toEqual([]);
        expect(tablesContaining([first.trackingNumber]), 'positive control: the Tracking Number is in orders')
          .toEqual(['orders']);
      });

      await test.step('a deliberate second purchase of the same lines is a new Order with its own password (R1)', async () => {
        const firstRow = orderRowFingerprint(first.trackingNumber);
        await fillCart();
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(ui, { items });
        await fillRecipient(ui, recipient);
        const response = await placeOrder(page, ui);
        const body = await expectPlacementResponse(response, { status: 201, guest: true });
        const sent = placementBodyOf(response.request())!;
        expect(sent.placementId, 'a new placement id').not.toBe(first.placementId);
        expect(body.order.trackingNumber).not.toBe(first.trackingNumber);
        expect(body.guestPassword).not.toBe(first.password);
        const orders = storedOrders({ placementIds: [first.placementId, sent.placementId] });
        expect(orders).toHaveLength(2);
        expect(orders.map((order) => order.outbox)).toEqual([1, 1]);
        expect(orders[1].guestBindingHash, 'the same browser session, the same binding').toBe(orders[0].guestBindingHash);
        expect(orderRowFingerprint(first.trackingNumber), 'Order 1 is untouched').toBe(firstRow);
      });
    });
});

test.describe('E2E-25-02 account checkout with the saved default address', () => {
  test('E2E-25-02 a Customer places an Order to the preselected default address after a token refresh and the cart empties',
    t5('@cross-12-25', '@cross-24-25', '@cross-03-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Account ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} Napa`, '12.00');
      const p2 = await seedCartProduct(admin, category.id, `${word()} Strips`, '40.00', null, { saleUnit: 'Box of 5 strips' });
      const items = '132.00';
      const book = await AddressApi.register(api);
      const customer = book.user;
      const other = syntheticAddress({ isDefault: true });
      expect((await book.create(other)).status()).toBe(201);
      const preferred = syntheticAddress({ isDefault: true, label: 'Office' });
      expect((await book.create(preferred)).status()).toBe(201);
      expect((await book.book()).items.find(({ isDefault }) => isDefault)?.id, 'the second address is the default').toBe(preferred.id);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: p1.id, quantity: 1 }, { productId: p2.id, quantity: 3 }]);
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);

      await signInWithCart(page, customer);
      await loadWithAccountCart(page, () => page.goto(checkoutPath));
      await ready(ui, { account: true, items });

      await test.step('the default address is preselected; the other is reachable and selectable by keyboard', async () => {
        const preferredRadio = addressRadio(ui, preferred.addressLine);
        const otherRadio = addressRadio(ui, other.addressLine);
        await expect(preferredRadio).toBeChecked();
        await expect(otherRadio).not.toBeChecked();
        await expect(ui.newAddress, 'New address is the last choice').toBeVisible();
        await preferredRadio.focus();
        await arrowTo(page, otherRadio, 'ArrowDown');
        await arrowTo(page, preferredRadio, 'ArrowUp');
      });

      await test.step('after more than one token lifetime, Place order creates one Order for the default address', async () => {
        await page.waitForTimeout(accessTokenLifetimeMs + 1_000);
        const response = await placeOrder(page, ui);
        await expectPlacementResponse(response, { status: 201, guest: false, absent: privateValues(recipientOf(preferred), [p1.id, p2.id]) });
        expect(calls.placementIds(), 'every placement request carried the same id').toHaveLength(1);
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.trackingCode).toHaveCount(1);
        await expect(ui.passwordCode, 'no password panel for an account').toHaveCount(0);
        await expect(ui.text(checkoutCopy.shownOnce)).toHaveCount(0);
        const orders = storedOrders({ customer: customer.username });
        expect(orders).toHaveLength(1);
        expect(orders[0]).toMatchObject({
          customerUsername: customer.username, guestBindingHash: null, hasVerifier: false, ...recipientOf(preferred),
          itemsTotal: items, deliveryFee: illustrativeDeliveryFee, originalTotal: checkoutTotal(items), outbox: 1,
          placementId: calls.placementIds()[0],
        });
      });

      await test.step('the account cart is empty on the server, in the table and in the header', async () => {
        expect((await account.get()).cart.lines).toEqual([]);
        expect(storedAccountCart(customer.username).lines).toEqual([]);
        await expectHeaderCount(page, 0);
      });
    });
});

test.describe('E2E-25-03 manual address and the save prompt', () => {
  test('E2E-25-03 an Order to a new address offers Save address; a full book refuses it and leaves the Order',
    t5('@cross-12-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Manual ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} Manual`, '25.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: p1.id, quantity: 1 }]);
      const ui = checkoutUi(page);
      const manual = syntheticRecipient();

      await signInWithCart(page, customer);
      await loadWithAccountCart(page, () => page.goto(cartPath));
      await openCheckoutByLink(page);
      await ready(ui, { account: true, items: '25.00' });

      const before = storedAddressState(customer.username);
      await test.step('New address: the Order holds the typed fields and the book is not touched yet', async () => {
        await ui.newAddress.check();
        await fillRecipient(ui, manual);
        await expectPlacementResponse(await placeOrder(page, ui), { status: 201, guest: false });
        await expect(ui.placedHeading).toBeVisible();
        const [order] = storedOrders({ customer: customer.username });
        expect(order).toMatchObject({ ...manual, customerUsername: customer.username });
        expect(storedAddressState(customer.username), 'no saved address or change row yet').toEqual(before);
      });

      await test.step('the prompt shows the change allowance and one Save address button, without scrolling at 320 px', async () => {
        const allowance = (await book.book()).changeAllowance;
        await expect(ui.text(checkoutCopy.saveAddressPrompt)).toBeVisible();
        await expect(ui.text(checkoutCopy.changeNotice(allowance))).toBeVisible();
        await expect(ui.saveAddress).toHaveCount(1);
        const viewport = page.viewportSize();
        await page.setViewportSize({ width: 320, height: 800 });
        try {
          await expect(ui.saveAddress).toBeVisible();
          expect(await horizontalOverflow(page), 'no horizontal scroll at 320 px').toBe(0);
        } finally {
          if (viewport) await page.setViewportSize(viewport);
        }
      });

      await test.step('Save address adds a non-default address and one change row', async () => {
        await pressSaveAddress(ui);
        await expect(ui.text(checkoutCopy.addressSaved)).toBeVisible();
        const items = (await book.book()).items;
        expect(items).toHaveLength(2);
        expect(items.find((item) => item.addressLine === manual.addressLine)).toMatchObject({ ...manual, isDefault: false });
        expect(storedAddressChanges(customer.username)).toHaveLength(before.changes.length + 1);
      });

      await test.step('a book filled meanwhile refuses the second save; the Order, the cart and the book stay', async () => {
        await account.seed([{ productId: p1.id, quantity: 1 }]);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items: '25.00' });
        await ui.newAddress.check();
        await fillRecipient(ui, syntheticRecipient());
        const body = await expectPlacementResponse(await placeOrder(page, ui), { status: 201, guest: false });
        await expect(ui.text(checkoutCopy.saveAddressPrompt), 'two addresses: the prompt shows').toBeVisible();
        expect((await book.create(syntheticAddress())).status(), 'a third address from elsewhere').toBe(201);
        const order = orderRowFingerprint(body.order.trackingNumber);
        const full = storedAddressState(customer.username);
        expect(full.addresses).toHaveLength(3);
        await pressSaveAddress(ui);
        await expect(ui.text(checkoutCopy.addressBookFull)).toBeVisible();
        await expect(ui.placedHeading, 'the Order placed view stays').toBeVisible();
        expect(orderRowFingerprint(body.order.trackingNumber)).toBe(order);
        expect(storedAccountCart(customer.username).lines).toEqual([]);
        expect(storedAddressState(customer.username)).toEqual(full);
      });
    });
});

test.describe('E2E-25-04 checkout changed while open', () => {
  test('E2E-25-04a a Product deactivated while checkout is open is refused; after removing it the same id places the Order',
    t6('@cross-14-25', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Changed ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} kept`, '20.00');
      const p2 = await seedCartProduct(admin, category.id, `${word()} gone`, '35.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: p1.id, quantity: 1 }, { productId: p2.id, quantity: 1 }]);
      const ui = checkoutUi(page);

      await signInWithCart(page, customer);
      await loadWithAccountCart(page, () => page.goto(checkoutPath));
      await ready(ui, { account: true, items: '55.00' });

      let refusedId = '';
      await test.step('Place order after the deactivation answers CHECKOUT_CHANGED and writes nothing', async () => {
        await deactivateProduct(admin, p2.id);
        const response = await placeOrder(page, ui);
        await expectCheckoutError(response, 409, 'CHECKOUT_CHANGED');
        refusedId = placementBodyOf(response.request())!.placementId;
        expect(storedOrders({ placementIds: [refusedId] })).toEqual([]);
        expect(storedOrders({ customer: customer.username })).toEqual([]);
        expect(await account.quantities(), 'the account cart is unchanged').toEqual({ [p1.id]: 1, [p2.id]: 1 });
        await expect(ui.text(checkoutCopy.emptyUnavailable)).toBeVisible();
        await expect(ui.main.locator(`a[href="${cartPath}"]`).first(), 'a link back to the cart').toBeVisible();
        await expect(ui.placeOrder).toBeDisabled();
      });

      await test.step('removing the line on /cart keeps the stored id for account mode', async () => {
        await ui.main.locator(`a[href="${cartPath}"]`).first().click();
        await expect(page).toHaveURL(cartPath);
        const remove = cartUi(page).main.getByRole('button', {
          name: new RegExp(`^Remove (${escaped(p2.name)}|${escaped(cartCopy.unknownProduct)})$`),
        });
        await remove.click();
        await expect.poll(() => account.quantities()).toEqual({ [p1.id]: 1 });
        expect(await storedPlacement(page)).toEqual({ v: 1, placementId: refusedId, mode: 'account' });
      });

      await test.step('back through Checkout, the same id places one Order', async () => {
        await openCheckoutByLink(page);
        await ready(ui, { account: true, items: '20.00' });
        const response = await placeOrder(page, ui);
        await expectPlacementResponse(response, { status: 201, guest: false });
        expect(placementBodyOf(response.request())!.placementId, 'the refused id is reused').toBe(refusedId);
        const orders = storedOrders({ placementIds: [refusedId] });
        expect(orders).toHaveLength(1);
        expect(orders[0]).toMatchObject({ customerUsername: customer.username, itemsTotal: '20.00' });
      });
    });

  test('E2E-25-04b a reprice while a guest checkout is open is refused; placing again uses the same id and the new price',
    t6('@cross-16-25', '@cross-20-25'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Repriced ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} repriced`, '50.00');
      const ui = checkoutUi(page);

      await openStorefront(page, '/');
      await writeStoredCart(page, {
        v: 2, mergeId: randomUUID(),
        lines: [{ productId: p1.id, quantity: 1, seenPrice: '49.00', name: p1.name, saleUnit: p1.saleUnit }],
      });
      await openStorefront(page, checkoutPath);

      await test.step('checkout shows the server price, not the price seen earlier', async () => {
        await ready(ui, { items: '50.00' });
        await expect(ui.summary).not.toContainText(taka('49.00'));
      });

      let refusedId = '';
      const typed = syntheticRecipient();
      await test.step('after the reprice Place order answers CHECKOUT_CHANGED with the new total', async () => {
        await repriceProduct(admin, p1.id, '60.00');
        await fillRecipient(ui, typed);
        const response = await placeOrder(page, ui);
        await expectCheckoutError(response, 409, 'CHECKOUT_CHANGED');
        refusedId = placementBodyOf(response.request())!.placementId;
        expect(storedOrders({ placementIds: [refusedId] })).toEqual([]);
        await expect(ui.text(checkoutCopy.changed(taka(checkoutTotal('60.00'))))).toBeVisible();
      });

      await test.step('placing again on the same page reuses the id and snapshots the new price', async () => {
        await expect(ui.name, 'CHECKOUT_CHANGED keeps the typed fields').toHaveValue(typed.recipientName);
        await expect(ui.city).toHaveValue(typed.city);
        await expect(ui.placeOrder).toBeEnabled();
        const response = await placeOrder(page, ui);
        await expectPlacementResponse(response, { status: 201, guest: true });
        expect(placementBodyOf(response.request())!.placementId).toBe(refusedId);
        const [order] = storedOrders({ placementIds: [refusedId] });
        expect(order.originalTotal).toBe(checkoutTotal('60.00'));
        expect(order.lines[0]).toMatchObject({ itemId: p1.id, unitPrice: '60.00', lineTotal: '60.00' });
      });
    });
});

test.describe('E2E-25-05 closing account', () => {
  test('E2E-25-05 a closing account is refused, stays refused after a reload and its /cart offers no Checkout',
    t6('@security', '@cross-11-25', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Closing ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} closing`, '22.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: p1.id, quantity: 1 }]);
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);

      await signInWithCart(page, customer);
      await loadWithAccountCart(page, () => page.goto(cartPath));
      await openCheckoutByLink(page);
      await ready(ui, { account: true, items: '22.00' });

      try {
        await test.step('Place order after the closure request answers ACCOUNT_CLOSING and disables the button', async () => {
          setAccountState(customer.username, 'CLOSURE_REQUESTED');
          await expectCheckoutError(await placeOrder(page, ui), 409, 'ACCOUNT_CLOSING');
          await expect(ui.text(checkoutCopy.closing)).toBeVisible();
          await expect(ui.placeOrder).toBeDisabled();
          expect(storedOrders({ customer: customer.username })).toEqual([]);
          expect(await account.quantities()).toEqual({ [p1.id]: 1 });
        });

        await test.step('after a reload the closing state comes from the cart and no placement is sent', async () => {
          const sent = calls.placements().length;
          await loadWithAccountCart(page, () => page.reload());
          await expect(ui.text(checkoutCopy.closing)).toBeVisible();
          await expect(ui.placeOrder).toBeDisabled();
          expect(calls.placements()).toHaveLength(sent);
        });

        await test.step('the read-only closing /cart shows the lines and no link to /checkout', async () => {
          await loadWithAccountCart(page, () => page.goto(cartPath));
          await expect(accountCartUi(page).closing).toBeVisible();
          await expect(cartUi(page).line(p1.name)).toHaveCount(1);
          await expect(cartCheckout(page).anyCheckoutLink).toHaveCount(0);
        });
      } finally {
        setAccountState(customer.username, 'ACTIVE');
      }
    });
});

test.describe('E2E-25-06 recipient validation', () => {
  test('E2E-25-06 blank and invalid fields are linked errors that send nothing; Bengali and HTML-looking text is stored as typed',
    t6('@security'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Recipient ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} valid`, '15.00');
      const calls = recordCheckout(page);
      const dialogs: string[] = [];
      page.on('dialog', (dialog) => { dialogs.push(dialog.type()); void dialog.dismiss(); });
      const ui = checkoutUi(page);

      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '15.00' });
      const valid = syntheticRecipient();

      await test.step('each blank required field is marked, described and focused; nothing is sent', async () => {
        for (const [index, field] of ui.fields.entries()) {
          await fillRecipient(ui, valid);
          await field.fill('');
          await ui.placeOrder.click();
          await expectFieldError(field, checkoutCopy.fieldInvalid);
          await expect(field, `blank field ${index} receives focus`).toBeFocused();
        }
        expect(calls.placements()).toEqual([]);
        expect(calls.bindings(), 'not even a binding call').toEqual([]);
      });

      // Ticket 65 (plan 4.6, case 10): Bengali digits are typed Latin, so a ten-digit value is the short, invalid one.
      await test.step('a mobile of 10 Bengali digits shows Latin and is invalid', async () => {
        await fillRecipient(ui, valid);
        await ui.mobile.fill('');
        await ui.mobile.pressSequentially('০১৭১২৩৪৫৬৭');
        await expect(ui.mobile).toHaveValue('0171234567');
        await ui.placeOrder.click();
        await expectFieldError(ui.mobile, checkoutCopy.fieldInvalid);
        await expect(ui.mobile).toBeFocused();
        expect(calls.placements()).toEqual([]);
      });

      await test.step('a mobile of 11 Bengali digits shows Latin and has no field error', async () => {
        await fillRecipient(ui, valid);
        await ui.mobile.fill('');
        await ui.mobile.pressSequentially('০১৭১২৩৪৫৬৭৮');
        await expect(ui.mobile).toHaveValue('01712345678');
        await expect(ui.mobile).not.toHaveAttribute('aria-invalid', 'true');
        expect(calls.placements()).toEqual([]);
      });

      await test.step('Bengali and HTML-looking text is placed and stored exactly, and never becomes markup', async () => {
        const typed = {
          recipientName: 'রহিম উদ্দিন <b>x</b>', mobile: valid.mobile, addressLine: 'বাড়ি ১২, <b>x</b> রোড', city: 'ঢাকা <b>x</b>',
        };
        await fillRecipient(ui, typed);
        // Ticket 65 (plan 4.6, case 10): the mobile is typed in Bengali digits and is placed, and stored, Latin.
        await ui.mobile.fill('');
        await ui.mobile.pressSequentially('০১৭১২৩৪৫৬৭৮');
        await expect(ui.mobile).toHaveValue('01712345678');
        typed.mobile = '01712345678';
        const response = await placeOrder(page, ui);
        await expectPlacementResponse(response, { status: 201, guest: true });
        expect(placementBodyOf(response.request())).toMatchObject({ address: { mobile: '01712345678' } });
        const [order] = storedOrders({ placementIds: [placementBodyOf(response.request())!.placementId] });
        expect(order).toMatchObject(typed);
        await expect(ui.placedHeading).toBeVisible();
        await expect(page.locator('b').filter({ hasText: /^x$/ }), 'no element from the typed text').toHaveCount(0);
        expect(dialogs).toEqual([]);
      });
    });
});

test.describe('E2E-25-07 a guest signs in at checkout', () => {
  test('E2E-25-07 Have an account? Sign in, then the merged account cart checks out to the default address',
    t5('@cross-23-25', '@cross-24-25', '@cross-12-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Sign in ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} guest`, '18.00');
      const p2 = await seedCartProduct(admin, category.id, `${word()} saved`, '26.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      const home = syntheticAddress({ isDefault: true });
      expect((await book.create(home)).status()).toBe(201);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: p2.id, quantity: 1 }]);
      const ui = checkoutUi(page);

      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '18.00' });

      await test.step('the sign-in link leads to /sign-in; signing in lands on /account and merges the guest cart', async () => {
        await ui.signInLink.click();
        await expect(page).toHaveURL('/sign-in');
        await signInWithCart(page, customer);
        await expect.poll(() => account.quantities()).toEqual({ [p2.id]: 1, [p1.id]: 1 });
      });

      await test.step('checkout shows both lines from the account cart with the default address', async () => {
        await loadWithAccountCart(page, () => page.goto(cartPath));
        await openCheckoutByLink(page);
        await ready(ui, { account: true, items: '44.00' });
        await expect(addressRadio(ui, home.addressLine)).toBeChecked();
      });

      await test.step('after placement the account cart, the tab cart and the header are empty', async () => {
        const response = await placeOrder(page, ui);
        await expectPlacementResponse(response, { status: 201, guest: false });
        expect(placementBodyOf(response.request())!.lines).toEqual(expect.arrayContaining([
          { productId: p1.id, quantity: 1 }, { productId: p2.id, quantity: 1 },
        ]));
        expect((await account.get()).cart.lines).toEqual([]);
        expect((await storedCart(page))?.lines ?? []).toEqual([]);
        await expectHeaderCount(page, 0);
        expect(storedOrders({ customer: customer.username })[0]).toMatchObject(recipientOf(home));
      });
    });
});

test.describe('E2E-25-13 a staff account places an Order', () => {
  test('E2E-25-13 a Moderator sees the same Checkout link and form and places an Order on its own account',
    t5('@cross-08-25', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Staff ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} staff`, '19.00');
      const moderator = await registerThroughApi(api);
      grantRole(moderator.username, 'MODERATOR');
      const account = accountCartApi(api, moderator);
      await account.seed([{ productId: p1.id, quantity: 1 }]);
      const ui = checkoutUi(page);

      await signInStaff(page, moderator);
      await loadWithAccountCart(page, () => page.goto(cartPath));
      await openCheckoutByLink(page);
      await ready(ui, { account: true, items: '19.00' });
      await expect(ui.radios, 'no saved address: the four fields').toHaveCount(0);
      await fillRecipient(ui, syntheticRecipient());
      await expectPlacementResponse(await placeOrder(page, ui), { status: 201, guest: false });
      await expect(ui.placedHeading).toBeVisible();
      const orders = storedOrders({ customer: moderator.username });
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ customerUsername: moderator.username, guestBindingHash: null, hasVerifier: false });
      expect((await account.get()).cart.lines).toEqual([]);
    });
});
