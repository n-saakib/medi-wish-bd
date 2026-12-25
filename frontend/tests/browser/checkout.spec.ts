import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expectFieldError } from './accountRecoverySupport';
import { AddressApi, storedAddressChanges, storedAddressState, syntheticAddress } from './addressSupport';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import {
  accountCartApi, addFromCard, addFromProductPage, cardCart, cartCopy, cartPath, cartStorageKey, cartUi, deactivateProduct,
  expectHeaderCount, expectNoGuestCart, expectTargets, horizontalOverflow, loadWithAccountCart, openCart, productCart,
  recordAccountCart, repriceProduct, seedCartProduct, signInWithCart, storedAccountCart, storedCart, storedQuantities,
  summaryRow, test, watchStorageWrites, webStorageText, writeStoredCart,
} from './cartSupport';
import {
  bindingCookieName, cartCheckout, cartCheckoutCopy, checkoutCopy, checkoutPath, checkoutRoutes, checkoutTotal, checkoutUi,
  csrfToken, expectCartCheckout, expectCheckoutError, expectPlacementResponse, failCheckout, fillRecipient,
  guestPasswordPattern, holdCheckout, illustrativeDeliveryFee, isDeliveryFeeRequest, isPlacementRequest,
  loseCheckoutAnswer, lostBody, openCheckoutByLink, orderRowFingerprint, placeGuestOrderInContext, placementBodyOf,
  placementResponseWhere, placementStorageKey, pressSaveAddress, ready, recipientOf, recordCheckout, secretForms,
  seedDiscountedProduct, storedOrders, storedPlacement, stubClipboard, syntheticRecipient, tablesContaining,
  type CheckoutUi, type Recipient,
} from './checkoutSupport';
import { languageSwitch } from './banglaJourneySupport';
import { pinGuestEmailOptionOff } from './guestPasswordEmailSupport';
import { mainTrackingLinks } from './guestTrackingSupport';
import { banglaCopy } from './localeSupport';
import { escaped, hasFocusRing, word } from './searchSupport';
import { lowerUuid, openStorefront, storefront, taka } from './storefrontSupport';
import { accessTokenLifetimeMs, apiLogPath, apiUrl } from './testApi';

/**
 * Guest and account COD checkout on `/checkout` (Ticket 25, E2E-25-01…12) against the real jar, PostgreSQL and the built
 * Next server. Each case creates its own Products, Customer and addresses (names start with a `word()`); no Tracking
 * Number, password, recipient or request body is written to a title or log. Access tokens live 10 seconds, so no case
 * counts raw requests: `recordCheckout` leaves the `401` attempts out. Network control lets each request reach the
 * server (or not) exactly as the case needs; a lost answer is read only by the test and never printed.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t25', '@t25-T5', '@t25-ui', ...extra] });
const t6 = (...extra: string[]) => ({ tag: ['@t25', '@t25-T6', '@t25-ui', ...extra] });

/** The English `errors.tooManyAttempts` text (Ticket 78). */
const tooManyAttempts = 'Too many attempts. Try again later.';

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

async function noSideScroll(page: Page, state: string): Promise<void> {
  expect(await horizontalOverflow(page), `no horizontal scroll: ${state}`).toBe(0);
}

/** Whether `text` contains any of `secrets`, ignoring case. Returns only a boolean, so no secret reaches a report. */
function leaks(text: string, secrets: string[]): boolean {
  const lower = text.toLowerCase();
  return secrets.some((secret) => lower.includes(secret.toLowerCase()));
}

test('E2E-25-01 E2E-25-11 a guest places a COD Order and sees the Tracking Number and one-time password',
  t5('@t25-T7', '@smoke', '@cross-23-25', '@cross-16-25'), async ({ page, actors, context, api }) => {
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
    const started = Date.now();

    await test.step('/cart and /checkout show the items total, the fixed Delivery Fee and items + fee', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      const card = storefront(page).card(a.name);
      await addFromCard(card, a.name);
      await cardCart(card, a.name).increase.click();
      await expect.poll(() => cardCart(card, a.name).count()).toBe(2);
      await openStorefront(page, `/products/${b.id}`);
      await addFromProductPage(page, b.name, 1);
      await expect(productCart(page, b.name).message(cartCopy.added)).toBeVisible();
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 2, [b.id]: 1 });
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

    await test.step('the account placement route refuses a caller without a token', async () => {
      const refused = await api.post(checkoutRoutes.accountOrders, {
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: b.id, quantity: 1 }],
          address: syntheticRecipient(), expectedTotal: checkoutTotal('135.00'),
        }),
      });
      const error = await expectCheckoutError(refused, 401, 'AUTHENTICATION_REQUIRED');
      expect(error.message).toBe('Authentication is required.');
      expect(Date.now() - started, 'the guest purchase runs in under 30 s after seeding').toBeLessThan(30_000);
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
  });

test('E2E-25-12 a keyboard-only guest checkout at 320 and 1280 px, with a blank submit and the confirmation',
  { tag: ['@t25', '@t25-T7', '@a11y', '@compat'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Keyboard ${token()}`);
    const p1 = await seedCartProduct(admin, category.id, `${word()} keyboard`, '16.00');
    const ui = checkoutUi(page);
    const recipient = syntheticRecipient();
    const openFilledCheckout = async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '16.00' });
    };

    await page.setViewportSize({ width: 320, height: 800 });
    await openFilledCheckout();

    await test.step('every field is labelled and the Tab order runs through the fields to Place order', async () => {
      for (const field of ui.fields) await expect(field).toHaveAccessibleName(/\S/);
      await expect(ui.address).toHaveAttribute('placeholder', checkoutCopy.addressPlaceholder);
      await expect(ui.mobile).toHaveAttribute('inputmode', 'numeric');
      await noSideScroll(page, 'form at 320 px');
      await tabTo(page, ui.name);
      expect(await hasFocusRing(ui.name), 'amber focus ring on Name').toBe(true);
      for (const next of [ui.mobile, ui.address, ui.city]) {
        await page.keyboard.press('Tab');
        await expect(next).toBeFocused();
      }
      await tabTo(page, ui.placeOrder, 10);
      expect(await hasFocusRing(ui.placeOrder), 'amber focus ring on Place order').toBe(true);
    });

    await test.step('a blank submit marks the first field, focuses it and announces the error', async () => {
      await page.keyboard.press('Enter');
      await expectFieldError(ui.name, checkoutCopy.fieldInvalid);
      await expect(ui.name).toBeFocused();
      const announced = ui.main.locator('[role="alert"], [aria-live="polite"], [aria-live="assertive"]')
        .filter({ hasText: /\S/ });
      expect(await announced.count(), 'the error is announced in a live region').toBeGreaterThanOrEqual(1);
      await noSideScroll(page, 'error state at 320 px');
    });

    await test.step('typed with the keyboard and placed with Enter, the confirmation takes focus', async () => {
      await ui.name.focus();
      for (const value of [recipient.recipientName, recipient.mobile, recipient.addressLine, recipient.city]) {
        await page.keyboard.press('Control+A');
        await page.keyboard.type(value);
        await page.keyboard.press('Tab');
      }
      await tabTo(page, ui.placeOrder, 10);
      const answered = placementResponseWhere(page);
      await page.keyboard.press('Enter');
      expect((await answered).status()).toBe(201);
      await expect(ui.placedHeading).toBeFocused();
    });

    await test.step('the confirmation: 44 px Copy buttons reachable by Tab, the shown-once text, no side scroll', async () => {
      await expect(ui.copyButtons).toHaveCount(2);
      await expectTargets([ui.copyTracking, ui.copyPassword]);
      await tabTo(page, ui.copyTracking, 20);
      expect(await hasFocusRing(ui.copyTracking), 'amber focus ring on Copy').toBe(true);
      await tabTo(page, ui.copyPassword, 5);
      await expect(ui.text(checkoutCopy.shownOnce)).toBeVisible();
      await expect(ui.placedHeading, 'the status is stated in text, not only by colour').toHaveText(checkoutCopy.placed);
      await noSideScroll(page, 'confirmation at 320 px');
      await page.setViewportSize({ width: 1280, height: 800 });
      await noSideScroll(page, 'confirmation at 1280 px');
    });

    await test.step('at 1280 px the form and its error state do not scroll sideways', async () => {
      await openFilledCheckout();
      await noSideScroll(page, 'form at 1280 px');
      await ui.placeOrder.click();
      await expectFieldError(ui.name, checkoutCopy.fieldInvalid);
      await noSideScroll(page, 'error state at 1280 px');
    });
  });

test('E2E-25-10 the guest password is shown once, copied on request and never stored, logged or sent again; a second purchase is a new Order',
  { tag: ['@t25', '@t25-T6', '@regression', '@security', '@recovery'] }, async ({ page, actors, context }) => {
    const writes = await watchStorageWrites(page);
    const clipboard = await stubClipboard(page);
    const consoleTexts: string[] = [];
    page.on('console', (message) => consoleTexts.push(message.text()));
    const requestUrls: string[] = [];
    const requestBodies: string[] = [];
    page.on('request', (request) => {
      requestUrls.push(request.url());
      const data = request.postData();
      if (data !== null) requestBodies.push(data);
    });
    const admin = await actors('admin');
    const category = await createCategory(admin, `Hygiene ${token()}`);
    const p1 = await seedCartProduct(admin, category.id, `${word()} hygiene`, '28.00');
    const total = checkoutTotal('28.00');
    const calls = recordCheckout(page);
    const ui = checkoutUi(page);
    // `history.state`, the URL and live web storage of the current entry; read on the entry that showed the password,
    // after leaving it and after Back to it, and at the end, then scanned once both passwords are known.
    const samples: string[] = [];
    const sample = async () => {
      samples.push(await page.evaluate(() => `${JSON.stringify(history.state)} ${location.href}`));
      samples.push(await webStorageText(page));
    };

    const fillAndOpenCheckout = async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '28.00' });
      await fillRecipient(ui, syntheticRecipient());
    };

    let password = '';
    let tracking = '';
    let placementId = '';
    await test.step('the placement answer and the /checkout document are no-store', async () => {
      await fillAndOpenCheckout();
      const response = await placeOrder(page, ui);
      const body = await expectPlacementResponse(response, { status: 201, guest: true });
      password = body.guestPassword!;
      tracking = body.order.trackingNumber;
      placementId = placementBodyOf(response.request())!.placementId;
      await expect(ui.passwordCode).toHaveText(password);
      const document = await page.request.get(checkoutPath);
      expect(document.headers()['cache-control'] ?? '', 'the /checkout document').toMatch(/no-store/);
    });

    await test.step('Copy hands the displayed password to the clipboard', async () => {
      await ui.copyPassword.click();
      await expect.poll(() => clipboard.writes.includes(password), 'the stub received the password').toBe(true);
      await sample();
    });

    await test.step('Continue shopping, then Back, shows no password and no Tracking Number', async () => {
      await ui.continueShopping.click();
      await expect(page).toHaveURL('/');
      await sample();
      await page.goBack();
      await expect(page).toHaveURL(checkoutPath);
      await sample();
      await expect(ui.main.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
      await expect(ui.passwordCode).toHaveCount(0);
      await expect(ui.trackingCode).toHaveCount(0);
      expect(leaks(await page.locator('body').innerText(), [password, tracking]), 'nothing of the Order shows').toBe(false);
    });

    let secondPassword = '';
    await test.step('a second purchase whose answer is lost replays on Try again: 200, a new Order, no password', async () => {
      const firstRow = orderRowFingerprint(tracking);
      await fillAndOpenCheckout();
      const lose = await loseCheckoutAnswer(page, isPlacementRequest);
      await ui.placeOrder.click();
      await lose.arrived();
      await lose.stop();
      const lost = lostBody(lose.answers[0]);
      secondPassword = lost.guestPassword ?? '';
      expect(guestPasswordPattern.test(secondPassword), 'the lost 201 carried a password').toBe(true);
      expect(secondPassword === password, 'the second Order has its own password').toBe(false);
      const answered = placementResponseWhere(page);
      await ui.tryAgain.click();
      const body = await expectPlacementResponse(await answered, { status: 200, guest: true });
      expect(body.order.trackingNumber).toBe(lost.order.trackingNumber);
      expect(body.order.trackingNumber, 'the same lines bought again are a new Order (R1)').not.toBe(tracking);
      await expect(ui.text(checkoutCopy.payOnDelivery(taka(total)))).toBeVisible();
      await expect(ui.text(checkoutCopy.alreadyPlaced(body.order.trackingNumber))).toBeVisible();
      await expect(ui.text(checkoutCopy.contactSupport)).toBeVisible();
      await expect(ui.passwordCode).toHaveCount(0);
      const secondId = calls.placements().at(-1)!.body!.placementId;
      expect(secondId, 'a new placement id').not.toBe(placementId);
      expect(storedOrders({ placementIds: [secondId] })).toHaveLength(1);
      const orders = storedOrders({ placementIds: [placementId, secondId] });
      expect(orders).toHaveLength(2);
      expect(orders.map((order) => order.outbox)).toEqual([1, 1]);
      expect(orders[1].guestBindingHash, 'the same browser session, the same binding').toBe(orders[0].guestBindingHash);
      expect(orderRowFingerprint(tracking), 'Order 1 is untouched').toBe(firstRow);
      await expect.poll(() => storedPlacement(page)).toBeNull();
      await expect.poll(async () => (await storedCart(page))?.lines.length ?? 0).toBe(0);
    });

    await test.step('a reload is no-store and shows no password, no Tracking Number and an empty cart', async () => {
      const reloaded = await page.reload();
      expect(reloaded?.headers()['cache-control'] ?? '', 'the reloaded document').toMatch(/no-store/);
      await expect(ui.main.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
      await expect(ui.passwordCode).toHaveCount(0);
      await expect(ui.trackingCode).toHaveCount(0);
    });

    await test.step('no form of either password and not the binding cookie appears anywhere the page or API keeps', async () => {
      const cookie = (await context.cookies(apiUrl + checkoutRoutes.guestOrders)).find(({ name }) => name === bindingCookieName);
      expect(cookie, 'the binding cookie').toBeDefined();
      const secrets = [...secretForms(password), ...secretForms(secondPassword), cookie!.value];
      expect(leaks(JSON.stringify(writes), secrets), 'web storage writes').toBe(false);
      expect(await page.evaluate(async () => (await indexedDB.databases()).length), 'no IndexedDB').toBe(0);
      await sample();
      expect(samples.length, 'four samples were taken').toBe(8);
      expect(leaks(samples.join('\n'), secrets), 'history.state, location and live web storage on every sampled entry')
        .toBe(false);
      const otherCookies = (await context.cookies()).filter(({ name }) => name !== bindingCookieName);
      expect(leaks(otherCookies.map(({ value }) => value).join('\n'), secretForms(password).concat(secretForms(secondPassword))),
        'cookie values').toBe(false);
      expect(leaks(requestUrls.join('\n'), secrets), 'request URLs').toBe(false);
      expect(leaks(requestBodies.join('\n'), secrets), 'request bodies').toBe(false);
      expect(leaks(consoleTexts.join('\n'), secrets), 'console messages').toBe(false);
      const log = readFileSync(apiLogPath, 'utf8');
      expect(log.includes('HTTP response status='), 'positive control: the API log records responses').toBe(true);
      expect(leaks(log, secrets), 'the API log').toBe(false);
    });
  });

test('E2E-25-02 E2E-25-07 E2E-25-08b a guest signs in at checkout and the merged cart goes to the default address; the placement id survives a refused press, leaving for the cart and a reload after a lost answer, and the same lines placed again return the one Order',
  t5('@t25-T6', '@recovery', '@cross-03-25', '@cross-12-25', '@cross-14-25', '@cross-23-25', '@cross-24-25'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Account ${token()}`);
    const p1 = await seedCartProduct(admin, category.id, `${word()} Napa`, '12.00');
    const p2 = await seedCartProduct(admin, category.id, `${word()} Strips`, '40.00', null, { saleUnit: 'Box of 5 strips' });
    const gone = await seedCartProduct(admin, category.id, `${word()} gone`, '35.00');
    const items = '132.00';
    const book = await AddressApi.register(api);
    const customer = book.user;
    const other = syntheticAddress({ isDefault: true });
    expect((await book.create(other)).status()).toBe(201);
    const preferred = syntheticAddress({ isDefault: true, label: 'Office' });
    expect((await book.create(preferred)).status()).toBe(201);
    expect((await book.book()).items.find(({ isDefault }) => isDefault)?.id, 'the second address is the default').toBe(preferred.id);
    const account = accountCartApi(api, customer);
    const saved = { productId: p2.id, quantity: 3 };
    await account.seed([saved]);
    const calls = recordCheckout(page);
    const cartCalls = recordAccountCart(page);
    const ui = checkoutUi(page);
    const absent = privateValues(recipientOf(preferred), [p1.id, p2.id]);

    await test.step('a guest adds two Products and follows "Have an account? Sign in"; the cart merges', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p1.name), p1.name);
      await addFromCard(storefront(page).card(gone.name), gone.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '47.00' });
      await ui.signInLink.click();
      await expect(page).toHaveURL('/sign-in');
      await signInWithCart(page, customer);
      await expect.poll(() => account.quantities()).toEqual({ [p2.id]: 3, [p1.id]: 1, [gone.id]: 1 });
    });

    await test.step('the default address is preselected; the other is reachable and selectable by keyboard', async () => {
      await loadWithAccountCart(page, () => page.goto(cartPath));
      await openCheckoutByLink(page);
      await ready(ui, { account: true, items: '167.00' });
      const preferredRadio = addressRadio(ui, preferred.addressLine);
      const otherRadio = addressRadio(ui, other.addressLine);
      await expect(preferredRadio).toBeChecked();
      await expect(otherRadio).not.toBeChecked();
      await expect(ui.newAddress, 'New address is the last choice').toBeVisible();
      await preferredRadio.focus();
      await arrowTo(page, otherRadio, 'ArrowDown');
      await arrowTo(page, preferredRadio, 'ArrowUp');
    });

    let refusedId = '';
    await test.step('Place order after a deactivation answers CHECKOUT_CHANGED and writes nothing', async () => {
      await deactivateProduct(admin, gone.id);
      const response = await placeOrder(page, ui);
      await expectCheckoutError(response, 409, 'CHECKOUT_CHANGED');
      refusedId = placementBodyOf(response.request())!.placementId;
      expect(storedOrders({ placementIds: [refusedId] })).toEqual([]);
      expect(storedOrders({ customer: customer.username })).toEqual([]);
      expect(await account.quantities(), 'the account cart is unchanged').toEqual({ [p2.id]: 3, [p1.id]: 1, [gone.id]: 1 });
      await expect(ui.text(checkoutCopy.emptyUnavailable)).toBeVisible();
      await expect(ui.main.locator(`a[href="${cartPath}"]`).first(), 'a link back to the cart').toBeVisible();
      await expect(ui.placeOrder).toBeDisabled();
    });

    await test.step('removing the line on /cart keeps the stored id for account mode', async () => {
      await ui.main.locator(`a[href="${cartPath}"]`).first().click();
      await expect(page).toHaveURL(cartPath);
      const remove = cartUi(page).main.getByRole('button', {
        name: new RegExp(`^Remove (${escaped(gone.name)}|${escaped(cartCopy.unknownProduct)})$`),
      });
      await remove.click();
      await expect.poll(() => account.quantities()).toEqual({ [p2.id]: 3, [p1.id]: 1 });
      expect(await storedPlacement(page)).toEqual({ v: 1, placementId: refusedId, mode: 'account' });
      await openCheckoutByLink(page);
      await ready(ui, { account: true, items });
      await expect(addressRadio(ui, preferred.addressLine)).toBeChecked();
    });

    const lose = await loseCheckoutAnswer(page, isPlacementRequest);
    let lostTracking = '';
    await test.step('after more than one token lifetime, Place order sends the same id and its answer is lost', async () => {
      await page.waitForTimeout(accessTokenLifetimeMs + 1_000);
      await ui.placeOrder.click();
      await lose.arrived();
      await expect(ui.alert(checkoutCopy.failed)).toBeVisible();
      await expect(ui.tryAgain).toBeVisible();
      expect(lose.answers[0].status).toBe(201);
      expect(absent.some((value) => lose.answers[0].text.includes(value)), 'the answer holds no private value').toBe(false);
      lostTracking = lostBody(lose.answers[0]).order.trackingNumber;
      expect(calls.placementIds(), 'every placement request carried the id of the refused press').toEqual([refusedId]);
      const orders = storedOrders({ customer: customer.username });
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({
        customerUsername: customer.username, guestBindingHash: null, hasVerifier: false, ...recipientOf(preferred),
        itemsTotal: items, deliveryFee: illustrativeDeliveryFee, originalTotal: checkoutTotal(items), outbox: 1,
        placementId: refusedId,
      });
    });

    await test.step('a reload shows the emptied cart, sends nothing, merges nothing and keeps the account id untouched', async () => {
      await lose.stop();
      const writes = await watchStorageWrites(page);
      const sent = calls.placements().length;
      await loadWithAccountCart(page, () => page.reload());
      await expect(ui.main.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
      expect(calls.placements(), 'no placement request').toHaveLength(sent);
      expect(await storedPlacement(page)).toEqual({ v: 1, placementId: refusedId, mode: 'account' });
      expect(writes.filter(({ key }) => key === placementStorageKey), 'no write while the session restored').toEqual([]);
      expect((await account.get()).cart.lines, 'the Order emptied the account cart').toEqual([]);
      expect(storedAccountCart(customer.username).lines).toEqual([]);
      await expectHeaderCount(page, 0);
      expect(cartCalls.merges(), 'still one merge request after the Order').toHaveLength(1);
      await expectNoGuestCart(page);
    });

    await test.step('refilled with the same lines, Place order replays the one Order and keeps the re-seeded cart', async () => {
      await account.seed([saved, { productId: p1.id, quantity: 1 }]);
      await loadWithAccountCart(page, () => page.reload());
      await ready(ui, { account: true, items });
      const response = await placeOrder(page, ui);
      const body = await expectPlacementResponse(response, { status: 200, guest: false, absent });
      expect(body.order.trackingNumber).toBe(lostTracking);
      expect(calls.placementIds()).toEqual([refusedId]);
      expect(storedOrders({ placementIds: [refusedId] })).toHaveLength(1);
      expect(storedOrders({ customer: customer.username })).toHaveLength(1);
      await expect.poll(() => storedPlacement(page)).toBeNull();
      expect(await account.quantities(), 'a replay writes nothing').toEqual({ [p2.id]: 3, [p1.id]: 1 });
      await expect(ui.placedHeading).toBeVisible();
      await expect(ui.trackingCode).toHaveText(lostTracking);
      await expect(ui.passwordCode, 'no password panel for an account').toHaveCount(0);
      await expect(ui.text(checkoutCopy.shownOnce)).toHaveCount(0);
      await expect(ui.continueShopping).toBeVisible();
      await expect(ui.viewCart).toHaveAttribute('href', '/cart');
    });
  });

test('E2E-25-08a a guest reloads after a lost answer; a changed resubmission shows the already-placed Order and empties the cart',
  t6('@chrome-only', '@recovery', '@cross-24-25'), async ({ page, actors }) => {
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
      const response = await placeOrder(page, ui);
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

test('E2E-25-09 a failed fee read blocks checkout until Try again, a double click sends one request, and Try again resends the same Order',
  t6('@chrome-only', '@outage'), async ({ page, actors }) => {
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

test('E2E-25-04b a reprice while checkout is open is refused; placing again uses the same id and the new price',
  t6('@chrome-only', '@cross-16-25', '@cross-20-25'), async ({ page, actors }) => {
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

test('E2E-25-03 E2E-25-06 an Order to a new address offers Save address; Bengali and HTML-looking text is stored as typed and shown as text',
  t5('@chrome-only', '@security', '@cross-12-25'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Manual ${token()}`);
    const p1 = await seedCartProduct(admin, category.id, `${word()} Manual`, '25.00');
    const book = await AddressApi.register(api);
    const customer = book.user;
    expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: p1.id, quantity: 1 }]);
    const ui = checkoutUi(page);
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => { dialogs.push(dialog.type()); void dialog.dismiss(); });
    const manual = {
      recipientName: 'রহিম উদ্দিন <b>x</b>', mobile: '01712345678', addressLine: 'বাড়ি ১২, <b>x</b> রোড', city: 'ঢাকা <b>x</b>',
    };
    const injected = () => page.locator('b').filter({ hasText: /^x$/ });

    await signInWithCart(page, customer);
    await loadWithAccountCart(page, () => page.goto(cartPath));
    await openCheckoutByLink(page);
    await ready(ui, { account: true, items: '25.00' });

    const before = storedAddressState(customer.username);
    await test.step('New address: the Order holds the typed text exactly and the book is not touched yet', async () => {
      await ui.newAddress.check();
      await fillRecipient(ui, manual);
      // Ticket 65 (plan 4.6, case 10): the mobile is typed in Bengali digits and is placed, and stored, Latin.
      await ui.mobile.fill('');
      await ui.mobile.pressSequentially('০১৭১২৩৪৫৬৭৮');
      await expect(ui.mobile).toHaveValue('01712345678');
      await expect(ui.mobile).not.toHaveAttribute('aria-invalid', 'true');
      const response = await placeOrder(page, ui);
      await expectPlacementResponse(response, { status: 201, guest: false });
      expect(placementBodyOf(response.request())).toMatchObject({ address: { mobile: '01712345678' } });
      await expect(ui.placedHeading).toBeVisible();
      const [order] = storedOrders({ customer: customer.username });
      expect(order).toMatchObject({ ...manual, customerUsername: customer.username });
      expect(storedAddressState(customer.username), 'no saved address or change row yet').toEqual(before);
      await expect(injected(), 'no element from the typed text').toHaveCount(0);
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

    await test.step('the address book shows the saved text as text', async () => {
      await page.goto('/account/addresses');
      await expect(page.getByRole('heading', { level: 1, name: 'Addresses' })).toBeVisible();
      for (const value of [manual.recipientName, manual.addressLine, manual.city]) {
        await expect(page.getByRole('main')).toContainText(value);
      }
      await expect(injected(), 'no element from the typed text').toHaveCount(0);
      expect(dialogs).toEqual([]);
    });
  });

test('E2E-78-01 the fourth guest Order from one browser is refused in English and Bangla, and the details stay',
  { tag: ['@t78', '@chrome-only', '@regression'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Limited ${token()}`);
    const p1 = await seedCartProduct(admin, category.id, `${word()} limited`, '24.00');
    const lines = [{ productId: p1.id, quantity: 1 }];
    const calls = recordCheckout(page);
    const ui = checkoutUi(page);
    const recipient = syntheticRecipient();

    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(p1.name), p1.name);
    await test.step('three guest Orders with three mobiles, sharing the cookies of this browser', async () => {
      const http = page.context().request;
      const csrf = await csrfToken(http);
      for (let placed = 0; placed < 3; placed += 1) {
        await placeGuestOrderInContext(http, csrf, lines, syntheticRecipient());
      }
    });
    await openStorefront(page, checkoutPath);
    await ready(ui, { items: '24.00' });

    await test.step('the fourth is refused: the message shows, the typed details and the cart stay, nothing is stored', async () => {
      await fillRecipient(ui, recipient);
      const response = await placeOrder(page, ui);
      await expectCheckoutError(response, 429, 'TOO_MANY_ATTEMPTS');
      await expect(ui.alert(tooManyAttempts)).toBeVisible();
      await expect(ui.alert(checkoutCopy.failed)).toHaveCount(0);
      for (const field of ui.fields) await expect(field).toBeEnabled();
      await expect(ui.name).toHaveValue(recipient.recipientName);
      await expect(ui.mobile).toHaveValue(recipient.mobile);
      await expect(ui.address).toHaveValue(recipient.addressLine);
      await expect(ui.city).toHaveValue(recipient.city);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p1.id]: 1 });
      await expect(ui.placeOrder).toBeEnabled();
      expect(calls.placements(), 'one placement request from the page').toHaveLength(1);
      expect(storedOrders({ placementIds: [placementBodyOf(response.request())!.placementId] })).toEqual([]);
    });

    await test.step('the message is Bangla after the language switch and the values are kept', async () => {
      await languageSwitch(page, 'en').click();
      await expect(ui.alert(banglaCopy('errors', 'tooManyAttempts'))).toBeVisible();
      for (const [field, value] of Object.entries(recipient)) {
        await expect(page.locator(`#checkout-${field}`)).toHaveValue(value);
      }
    });
  });
