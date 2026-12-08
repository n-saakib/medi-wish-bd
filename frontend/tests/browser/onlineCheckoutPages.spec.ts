import { randomUUID } from 'node:crypto';
import { AddressApi, syntheticAddress } from './addressSupport';
import { createCategory, expect, token } from './catalogSupport';
import { accountCartApi, cartCopy, cartPath, loadWithAccountCart, seedCartProduct, signInWithCart, storedCart, test } from './cartSupport';
import {
  checkoutCopy, checkoutPath, checkoutTotal, checkoutUi, csrfToken, ready, recordCheckout, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { detailUi, historyUi, orderHistoryRoutes } from './orderHistorySupport';
import {
  expectGatewayPage, expectPaymentError, gatewayStub, initiate, openGuestCheckout, paymentAttempts, paymentRoutes, paymentUi,
  placeFromCheckout, pressPay,
} from './paymentSupport';
import { word } from './searchSupport';
import { openStorefront, taka } from './storefrontSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 27 T5 page specs (E2E-27-01, 02): a guest and a signed-in Customer choose **Pay online**, place the Order and
 * reach the controlled gateway stub's page at the Order total. Each test creates its own Products and Customers; no
 * Tracking Number, password, `attemptKey`, gateway URL or reference is written to a title or log.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/checkout` has
 * no **Pay online** radio.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t27', '@t27-T5', ...extra] });

test.beforeEach(async () => { await gatewayStub().reset(); });

test.describe('E2E-27-01 guest online checkout', () => {
  test('E2E-27-01 a guest places an online Order and lands on the test gateway at the Order total',
    t5('@sanity', '@cross-23-27', '@cross-25-27'), async ({ page, actors, playwright }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Online ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} online`, '24.00');
      const items = '24.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const calls = recordCheckout(page);
      const siteUrls: string[] = [];
      const gatewayUrls: string[] = [];
      page.on('request', (request) => {
        const url = request.url();
        if (url.startsWith(frontendUrl) || url.startsWith(apiUrl)) siteUrls.push(url);
        if (url.startsWith(stub.origin)) gatewayUrls.push(url);
      });
      const recipient = syntheticRecipient();

      let placed!: { trackingNumber: string; password: string };
      await test.step('steps 1-2: Pay online, Place order sends one ONLINE placement', async () => {
        const ui = await openGuestCheckout(page, category.id, p, items);
        await expect(ui.payment.cod, 'Cash on Delivery is the default').toBeChecked();
        const body = await placeFromCheckout(page, ui, { recipient, guest: true });
        expect(calls.placements().length, 'exactly one placement request').toBe(1);
        expect(calls.placements()[0].body?.paymentMethod).toBe('ONLINE');
        expect(body.order.summary.total).toBe(total);
        placed = { trackingNumber: body.order.trackingNumber, password: body.guestPassword! };
      });

      await test.step('step 3: the Order placed view shows the password and Pay; Pay opens the gateway page', async () => {
        const ui = checkoutUi(page);
        const pay = paymentUi(page);
        await expect(ui.placedHeading).toBeVisible();
        await expect.poll(async () => (await ui.trackingCode.textContent())?.trim() === placed.trackingNumber,
          'the shown Tracking Number is the placed one').toBe(true);
        // Boolean comparison, so a failure prints no password.
        await expect.poll(async () => (await ui.passwordCode.textContent())?.trim() === placed.password,
          'the shown password is the placement password').toBe(true);
        await expect(pay.note(total)).toBeVisible();
        await expect(ui.text(checkoutCopy.payOnDelivery(taka(total))), 'no cash-on-delivery line').toHaveCount(0);
        await expect(pay.payNow(total)).toBeVisible();
        const response = await pressPay(page, total);
        expect(response.status(), 'a new attempt').toBe(201);
        await expectGatewayPage(page, total);
      });

      await test.step('one OPEN attempt at the total, one gateway call for it, one ONLINE Order, no secret in a URL', async () => {
        const attempts = paymentAttempts(placed.trackingNumber);
        expect(attempts.map(({ state, amount, currency, hasGatewayUrl }) => ({ state, amount, currency, hasGatewayUrl })))
          .toEqual([{ state: 'OPEN', amount: total, currency: 'BDT', hasGatewayUrl: true }]);
        const mine = await stub.callsFor([attempts[0].merchantReference]);
        expect(mine.length, 'one gateway call with tran_id = the reference').toBe(1);
        expect(mine[0].credentialMatches, 'the configured store password was sent').toBe(true);
        const orders = storedOrders({ trackingNumbers: [placed.trackingNumber] });
        expect(orders.map((order) => order.paymentMethod)).toEqual(['ONLINE']);
        for (const [index, url] of [...siteUrls, ...gatewayUrls, page.url()].entries()) {
          expect(url.includes(placed.trackingNumber), `URL ${index} carries no Tracking Number`).toBe(false);
          expect(url.includes(placed.password), `URL ${index} carries no password`).toBe(false);
        }
      });

      await test.step('Ticket 23: back on the site the guest cart is empty', async () => {
        await openStorefront(page, cartPath);
        await expect(page.getByRole('main').getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
        expect((await storedCart(page))?.lines.length ?? 0).toBe(0);
      });

      await test.step('step 4: a context with CSRF but no binding is refused; still one call', async () => {
        const http = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          const csrf = await csrfToken(http);
          const refused = await initiate(http, paymentRoutes.guest,
            { trackingNumber: placed.trackingNumber, attemptKey: randomUUID(), expectedAmount: total }, { csrf });
          await expectPaymentError(refused, 403, 'ACCESS_DENIED');
        } finally {
          await http.dispose();
        }
        const [attempt] = paymentAttempts(placed.trackingNumber);
        expect((await stub.callsFor([attempt.merchantReference])).length).toBe(1);
        expect(paymentAttempts(placed.trackingNumber).length).toBe(1);
      });
    });
});

test.describe('E2E-27-02 account online checkout', () => {
  test('E2E-27-02 a Customer pays online to the saved default address; My orders shows Online payment and no attempt data',
    t5('@cross-12-27', '@cross-24-27', '@cross-33-27'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Account online ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} account online`, '31.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: p.id, quantity: 1 }]);
      const items = '31.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const ui = checkoutUi(page);

      let trackingNumber = '';
      let gatewayUrl = '';
      await test.step('steps 1-2: Pay online to the default address, Place order, Pay opens the gateway', async () => {
        await signInWithCart(page, customer);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items });
        const body = await placeFromCheckout(page, ui, { guest: false });
        trackingNumber = body.order.trackingNumber;
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.passwordCode, 'no password panel for an account').toHaveCount(0);
        expect((await pressPay(page, total)).status()).toBe(201);
        await expectGatewayPage(page, total);
        gatewayUrl = page.url();
      });

      let reference = '';
      await test.step('one OPEN attempt, one call; the account cart is empty (Ticket 24)', async () => {
        const attempts = paymentAttempts(trackingNumber);
        expect(attempts.map((attempt) => attempt.state)).toEqual(['OPEN']);
        reference = attempts[0].merchantReference;
        expect((await stub.callsFor([reference])).length).toBe(1);
        expect(await account.quantities()).toEqual({});
      });

      await test.step('step 3: My orders lists the Order; its detail says Online payment and shows no attempt data', async () => {
        await loadWithAccountCart(page, () => page.goto(orderHistoryRoutes.listPage));
        const list = historyUi(page);
        await expect(list.row(trackingNumber)).toBeVisible();
        const leaks = [reference, gatewayUrl, new URL(gatewayUrl).pathname.split('/').pop()!];
        for (const [index, value] of leaks.entries()) {
          expect((await list.main.innerText()).includes(value), `list holds no attempt value ${index}`).toBe(false);
        }
        await list.rowLink(trackingNumber).click();
        const detail = detailUi(page);
        await expect(detail.trackingHeading(trackingNumber)).toBeVisible();
        await expect(detail.dateLineFor('ONLINE')).toBeVisible();
        await expect(detail.main).not.toContainText(checkoutCopy.cashOnDelivery);
        const text = await detail.main.innerText();
        for (const [index, value] of [...leaks, 'VERIFYING', 'NOT_OPENED'].entries()) {
          expect(text.includes(value), `detail holds no attempt value ${index}`).toBe(false);
        }
      });
    });
});
