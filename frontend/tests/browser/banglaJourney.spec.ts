import type { Browser, Page, Request } from '@playwright/test';
import {
  addToCartBangla, amountAfterLabel, cartHeading, cartLine, cartLink, capturedFor, expectBanglaPage, hasBengali,
  lookUpGuestOrder, notificationTemplate, openResultBangla, searchBangla, shownAmounts, signInBangla, signInBanglaAndLand,
} from './banglaJourneySupport';
import { apiStaff } from './apiSession';
import { cartApi, seedCartProduct, test, watchHydration, writeStoredCart } from './cartSupport';
import { createCategory, expect, token } from './catalogSupport';
import {
  checkoutTotal, expectPlacementResponse, isPlacementRequest, orderIdOf, orderTableCounts, placeAccountOrderThroughApi,
  placementResponseWhere, storedOrders, syntheticRecipient, trackingNumberPattern,
} from './checkoutSupport';
import { deliveryPerson } from './dispatchSupport';
import { banglaContext, banglaCopy, expectDigitSet } from './localeSupport';
import { word } from './searchSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 65 Bangla journeys on the main site (E2E-65-04…07), in contexts that opt in with the `NEXT_LOCALE=bn` cookie:
 * the guest COD journey, a Customer's sign-in failure and order history, a Moderator and a DeliveryPerson taking an Order
 * through confirm, ready, pickup and delivery, and a failing placement that is retried. Bangla text is read from
 * `messages/bn.json` through `banglaCopy`; the amounts the pages show are compared with the API's and the database's, so a
 * wrong digit or grouping fails here. Notifications are captured by the `capture` provider and must stay English.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t65', '@t65-T5', ...extra] });

/** The stored status of the Order, read from the database. */
function statusOf(trackingNumber: string): string {
  return storedOrders({ trackingNumbers: [trackingNumber] })[0]?.status ?? 'MISSING';
}

async function bnPage(browser: Browser) {
  const context = await banglaContext(browser, { baseURL: frontendUrl });
  const page = await context.newPage();
  return { context, page, hydration: watchHydration(page) };
}

const fieldIds = { name: '#checkout-recipientName', mobile: '#checkout-mobile', address: '#checkout-addressLine', city: '#checkout-city' };

/** Waits for the checkout Summary to show `total` after its Bangla Total label, with Bengali digits. */
async function expectCheckoutTotal(page: Page, total: string): Promise<void> {
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: banglaCopy('checkout', 'title'), exact: true }))
    .toBeVisible();
  await expect.poll(async () => amountAfterLabel(await page.getByRole('main').locator('.totals').first().innerText(),
    banglaCopy('checkout', 'total')), { message: 'the Summary Total after the Total label', timeout: 15_000 }).toBe(total);
}

test.describe('E2E-65-04 the guest Cash on Delivery journey in Bangla', () => {
  test('E2E-65-04 home, search, Product, cart, a rejected mobile, then the placed Order, tracking and English notifications',
    t5('@regression'), async ({ browser, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Journey ${token()}`);
      const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '135.00');
      const lines = [{ productId: product.id, quantity: 2 }];
      const quote = await cartApi(api).quote(lines);
      const total = checkoutTotal(quote.summary.items);
      const recipient = syntheticRecipient();
      const { context, page, hydration } = await bnPage(browser);
      let placements = 0;
      page.on('request', (request: Request) => { if (isPlacementRequest(request)) placements += 1; });
      try {
        await page.goto('/');
        await expectBanglaPage(page);
        await searchBangla(page, product.name);
        await openResultBangla(page, product.name);
        await addToCartBangla(page, 2);
        await cartLink(page).click();
        await expect(cartHeading(page)).toBeVisible();
        await expect(cartLine(page, product.name)).toBeVisible();

        // The Summary is busy until the quote answers.
        await expect(page.getByRole('main').locator('.totals')).not.toHaveAttribute('aria-busy', 'true');
        const cartAmounts = shownAmounts(await page.getByRole('main').locator('.totals').innerText());
        expect(cartAmounts.map((amount) => amount.value), 'the cart Summary shows the API quote').toContain(quote.summary.items);
        for (const amount of cartAmounts) expectDigitSet(amount.raw, 'beng');

        await page.getByRole('main').getByRole('link', { name: banglaCopy('cart', 'checkout'), exact: true }).click();
        await expect(page).toHaveURL('/checkout');
        await expectCheckoutTotal(page, total);
        await page.locator(fieldIds.name).fill(recipient.recipientName);
        await page.locator(fieldIds.mobile).fill('12345');
        await page.locator(fieldIds.address).fill(recipient.addressLine);
        await page.locator(fieldIds.city).fill(recipient.city);
        const place = page.getByRole('main').getByRole('button', { name: banglaCopy('checkout', 'placeOrder'), exact: true });
        await place.click();
        await expect(page.getByRole('main').getByText(banglaCopy('addresses', 'fieldInvalid')).first(),
          'the invalid mobile is explained in Bangla').toBeVisible();
        expect(placements, 'an invalid mobile sends no placement').toBe(0);

        await page.locator(fieldIds.mobile).fill(recipient.mobile);
        const answered = placementResponseWhere(page);
        await place.click();
        const answer = await expectPlacementResponse(await answered, { status: 201, guest: true });
        const trackingNumber = answer.order.trackingNumber;
        const password = answer.guestPassword!;
        expect(answer.order.summary.total, 'the placement total equals the quote and fee').toBe(total);

        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { name: banglaCopy('checkout', 'placed'), exact: true })).toBeVisible();
        const code = main.locator('code');
        await expect(code.filter({ hasText: trackingNumber }), 'a Latin Tracking Number').toBeVisible();
        await expect(code.filter({ hasText: password }), 'a Latin password').toBeVisible();
        expect(trackingNumber).toMatch(trackingNumberPattern);
        expect(trackingNumber).not.toMatch(/[\u09E6-\u09EF]/);
        const placedAmounts = shownAmounts(await main.innerText());
        expect(placedAmounts.map((amount) => amount.value), 'the Order placed page shows the total').toContain(total);
        for (const amount of placedAmounts) expectDigitSet(amount.raw, 'beng');

        const stored = storedOrders({ trackingNumbers: [trackingNumber] });
        expect(stored, 'exactly one Order exists').toHaveLength(1);
        expect(stored[0].paymentMethod).toBe('COD');
        expect(stored[0].status).toBe('PLACED');
        expect(stored[0].itemsTotal).toBe(quote.summary.items);

        await lookUpGuestOrder(page, trackingNumber, password);
        await expect(page).toHaveURL('/track/order');
        await expect.poll(async () => shownAmounts(await page.getByRole('main').innerText()).map((amount) => amount.value),
          '/track/order shows the same total').toContain(total);
        const trackedAmounts = shownAmounts(await page.getByRole('main').innerText());
        for (const amount of trackedAmounts) expectDigitSet(amount.raw, 'beng');
        await expect(page.getByRole('main').getByText(banglaCopy('orders', 'status.PLACED'), { exact: true }).first())
          .toBeVisible();

        const messages = await capturedFor(trackingNumber);
        const sms = notificationTemplate('notification.ORDER_PLACED.sms');
        for (const message of messages) expect(hasBengali(message.text), `${message.channel} stays English`).toBe(false);
        expect(messages.some((message) => message.channel === 'SMS' && sms.test(message.text)),
          'the placed SMS is the English template').toBe(true);
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });
});

test.describe('E2E-65-05 a Customer in Bangla', () => {
  test('E2E-65-05 a wrong password shows the Bangla error, then My orders and the Order detail show Bengali digits',
    t5('@regression'), async ({ browser, actors, api }) => {
      const admin = await actors('admin');
      const customer = await actors('customer');
      const category = await createCategory(admin, `Journey ${token()}`);
      const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '1250.00');
      const lines = [{ productId: product.id, quantity: 2 }];
      const placed = await placeAccountOrderThroughApi(api, customer.user, lines, syntheticRecipient());
      const trackingNumber = placed.order.trackingNumber;
      const total = placed.order.summary.total;
      const { context, page, hydration } = await bnPage(browser);
      try {
        await signInBangla(page, customer.user.username, `${customer.user.password}-wrong`);
        await expect(page.getByText(banglaCopy('errors', 'authenticationFailed'), { exact: true })).toBeVisible();
        await expect(page).toHaveURL('/sign-in');

        await signInBanglaAndLand(page, customer.user.username, customer.user.password);
        await expect(page).toHaveURL('/account');
        await page.goto('/account/orders');
        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1, name: banglaCopy('orders', 'title'), exact: true })).toBeVisible();
        const row = main.getByText(trackingNumber).first();
        await expect(row, 'the Order row shows its Latin Tracking Number').toBeVisible();
        const listText = await main.innerText();
        expect(listText).toContain(banglaCopy('orders', 'status.PLACED'));
        const listAmounts = shownAmounts(listText);
        expect(listAmounts.map((amount) => amount.value), 'the history shows the Order total').toContain(total);
        for (const amount of listAmounts) expectDigitSet(amount.raw, 'beng');
        expect(listText, 'the placed date is day, month name and year in Bengali digits')
          .toMatch(/[\u09E6-\u09EF]{1,2}\s+\S+\s+[\u09E6-\u09EF]{4}/);

        await main.getByRole('link').filter({ hasText: trackingNumber }).first().click();
        await expect(page).toHaveURL(new RegExp(`/account/orders/${orderIdOf(trackingNumber)}$`));
        const detail = page.getByRole('main');
        await expect(detail.getByText(trackingNumber).first()).toBeVisible();
        const detailText = await detail.innerText();
        const detailAmounts = shownAmounts(detailText);
        expect(detailAmounts.map((amount) => amount.value), 'the detail shows the Order total').toContain(total);
        expect(detailAmounts.map((amount) => amount.value), 'the detail shows the Delivery Fee')
          .toContain(placed.order.summary.deliveryFee);
        for (const amount of detailAmounts) expectDigitSet(amount.raw, 'beng');
        expect(detailText).toMatch(/[\u09E6-\u09EF]{1,2}\s+\S+\s+[\u09E6-\u09EF]{4}/);
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });
});

test.describe('E2E-65-06 staff and delivery in Bangla', () => {
  test('E2E-65-06 a Moderator confirms and marks ready, a DeliveryPerson picks up and delivers; notifications stay English',
    t5('@regression'), async ({ browser, actors, api }) => {
      test.setTimeout(150_000);
      const admin = await actors('admin');
      const customer = await actors('customer');
      const category = await createCategory(admin, `Journey ${token()}`);
      const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '135.00');
      const placed = await placeAccountOrderThroughApi(api, customer.user, [{ productId: product.id, quantity: 1 }],
        syntheticRecipient());
      const trackingNumber = placed.order.trackingNumber;
      const orderId = orderIdOf(trackingNumber);
      const moderator = await apiStaff(api, 'MODERATOR');
      const delivery = await deliveryPerson(api);

      const staff = await bnPage(browser);
      try {
        await signInBanglaAndLand(staff.page, moderator.user.username, moderator.user.password);
        await expect(staff.page).toHaveURL('/staff');
        await staff.page.goto(`/staff/orders/${orderId}`);
        await expect(staff.page.getByText(trackingNumber).first()).toBeVisible();

        const confirm = banglaCopy('staffOrders', 'confirm');
        await staff.page.getByRole('main').getByRole('button', { name: confirm, exact: true }).click();
        const confirmDialog = staff.page.getByRole('dialog');
        await expect(confirmDialog.getByRole('heading', { name: banglaCopy('staffOrders', 'dialogTitle'), exact: true }))
          .toBeVisible();
        await confirmDialog.getByRole('button', { name: confirm, exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is confirmed', timeout: 20_000 })
          .toBe('CONFIRMED');
        await expect(staff.page.getByText(banglaCopy('staffOrders', 'status.CONFIRMED'), { exact: true }).first())
          .toBeVisible();

        await staff.page.getByRole('main').getByRole('button', { name: banglaCopy('dispatch', 'markReady'), exact: true })
          .click();
        const readyDialog = staff.page.getByRole('dialog');
        await expect(readyDialog.getByRole('heading', { name: banglaCopy('dispatch', 'readyTitle'), exact: true }))
          .toBeVisible();
        const select = readyDialog.getByLabel(banglaCopy('dispatch', 'deliveryPerson'), { exact: true });
        const option = select.locator('option').filter({ hasText: delivery.user.username });
        await expect(option).toHaveCount(1);
        await select.selectOption((await option.getAttribute('value'))!);
        await readyDialog.getByRole('button', { name: banglaCopy('dispatch', 'confirmReady'), exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is ready', timeout: 20_000 })
          .toBe('READY_FOR_DELIVERY');
      } finally {
        await staff.context.close();
      }

      const courier = await bnPage(browser);
      try {
        await signInBanglaAndLand(courier.page, delivery.user.username, delivery.user.password);
        await courier.page.goto('/delivery');
        const main = courier.page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1, name: banglaCopy('delivery', 'title'), exact: true })).toBeVisible();
        await main.getByRole('button', { name: banglaCopy('delivery', 'tabs.READY_FOR_DELIVERY'), exact: true }).click();
        const card = main.getByRole('article').filter({ hasText: trackingNumber });
        await expect(card).toBeVisible();
        const cash = shownAmounts(await card.innerText());
        expect(cash.length, 'the card shows the cash to collect').toBeGreaterThan(0);
        for (const amount of cash) expectDigitSet(amount.raw, 'beng');

        const pickedUp = banglaCopy('delivery', 'pickedUp');
        await card.getByRole('button', { name: pickedUp, exact: true }).click();
        const pickupDialog = courier.page.getByRole('dialog');
        await expect(pickupDialog.getByRole('heading', { name: banglaCopy('delivery', 'dialogTitle'), exact: true }))
          .toBeVisible();
        await pickupDialog.getByRole('button', { name: pickedUp, exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is out for delivery', timeout: 20_000 })
          .toBe('OUT_FOR_DELIVERY');

        await main.getByRole('button', { name: banglaCopy('delivery', 'tabs.OUT_FOR_DELIVERY'), exact: true }).click();
        const outCard = main.getByRole('article').filter({ hasText: trackingNumber });
        await expect(outCard).toBeVisible();
        await outCard.getByRole('button', { name: banglaCopy('delivery', 'deliveredButton'), exact: true }).click();
        const deliveredDialog = courier.page.getByRole('dialog');
        await expect(deliveredDialog.getByRole('heading', { name: banglaCopy('delivery', 'deliveredTitle'), exact: true }))
          .toBeVisible();
        await deliveredDialog.getByRole('button', { name: banglaCopy('delivery', 'confirmDelivered'), exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is delivered', timeout: 20_000 })
          .toBe('DELIVERED');
        courier.hydration.expectNone();
      } finally {
        await courier.context.close();
      }
      staff.hydration.expectNone();

      const messages = await capturedFor(trackingNumber);
      for (const message of messages) expect(hasBengali(`${message.subject ?? ''}${message.text}`), `${message.channel} stays English`)
        .toBe(false);
    });
});

test.describe('E2E-65-07 a failed placement in Bangla', () => {
  test('E2E-65-07 a 500 and an aborted request show the page’s own Bangla copy, keep the cart, and the retry places one Order',
    t5('@regression'), async ({ browser, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Journey ${token()}`);
      const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '135.00');
      const recipient = syntheticRecipient();
      const serverText = 'Internal server failure text that only the server writes.';
      const { context, page, hydration } = await bnPage(browser);
      let attempts = 0;
      await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
        const request = route.request();
        if (request.method() === 'OPTIONS' || !isPlacementRequest(request)) return route.fallback();
        attempts += 1;
        if (attempts === 1) {
          return route.fulfill({
            status: 500, contentType: 'application/json',
            headers: { 'Access-Control-Allow-Origin': frontendUrl, 'Access-Control-Allow-Credentials': 'true' },
            body: JSON.stringify({ code: 'INTERNAL_ERROR', message: serverText, requestId: '00000000-0000-4000-8000-000000000001' }),
          });
        }
        if (attempts === 2) return route.abort('failed');
        return route.fallback();
      });
      try {
        await page.goto('/');
        await writeStoredCart(page, { v: 2, lines: [{ productId: product.id, quantity: 1, seenPrice: '135.00',
          name: product.name, saleUnit: product.saleUnit }] });
        await page.goto('/checkout');
        await expectCheckoutTotal(page, checkoutTotal('135.00'));
        await page.locator(fieldIds.name).fill(recipient.recipientName);
        await page.locator(fieldIds.mobile).fill(recipient.mobile);
        await page.locator(fieldIds.address).fill(recipient.addressLine);
        await page.locator(fieldIds.city).fill(recipient.city);
        const before = orderTableCounts();
        const main = page.getByRole('main');
        await main.getByRole('button', { name: banglaCopy('checkout', 'placeOrder'), exact: true }).click();

        const failed = main.getByText(banglaCopy('checkout', 'failed'), { exact: true });
        await expect(failed, 'the 500 shows the page’s own copy').toBeVisible();
        await expect(main.getByText(serverText), 'the server’s English text is never shown').toHaveCount(0);
        const retry = main.getByRole('button', { name: banglaCopy('checkout', 'retry'), exact: true });
        await expect(retry).toBeVisible();
        expect(orderTableCounts().orders, 'the 500 placed nothing').toBe(before.orders);
        expect(await page.evaluate(() => sessionStorage.getItem('mediwish.cart')), 'the cart is intact').toContain(product.id);

        await retry.click();
        await expect.poll(() => attempts, { message: 'the aborted attempt was made' }).toBeGreaterThanOrEqual(2);
        await expect(failed, 'the aborted request shows the same copy').toBeVisible();
        expect(orderTableCounts().orders, 'the aborted request placed nothing').toBe(before.orders);

        const answered = placementResponseWhere(page);
        await retry.click();
        const answer = await expectPlacementResponse(await answered, { status: 201, guest: true });
        await expect(main.getByRole('heading', { name: banglaCopy('checkout', 'placed'), exact: true })).toBeVisible();
        expect(orderTableCounts().orders, 'exactly one Order after the retry').toBe(before.orders + 1);
        expect(storedOrders({ trackingNumbers: [answer.order.trackingNumber] }), 'the Order exists once').toHaveLength(1);
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });
});
