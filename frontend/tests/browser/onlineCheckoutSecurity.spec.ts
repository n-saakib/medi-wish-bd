import { readFileSync } from 'node:fs';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test, watchStorageWrites, webStorageText } from './cartSupport';
import {
  bindingCookieName, checkoutRoutes, checkoutTotal, checkoutUi, csrfToken, placementStorageKey, recordCheckout,
  secretForms, storedPlacement, syntheticRecipient, tablesContaining,
} from './checkoutSupport';
import {
  expectGatewayPage, expectPaymentError, gatewayStub, initiate, openGuestCheckout, paymentAttempts, paymentRoutes,
  placeFromCheckout, pressPay, storePassword,
} from './paymentSupport';
import { word } from './searchSupport';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 27 T6 security spec (E2E-27-07): a leaked initiation body on another guest binding is refused, and no
 * secret of the payment flow reaches web storage, a site URL, the database, the API log or the gateway call. Every
 * check is a boolean with an index, so no secret is printed.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: `/checkout` has
 * no **Pay online** radio.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t27', '@t27-T6', ...extra] });

test.beforeEach(async () => { await gatewayStub().reset(); });

test.describe('E2E-27-07 leaked key and privacy', () => {
  test('E2E-27-07 a leaked initiation body is refused on another binding and no payment secret is stored or logged',
    t6('@security'), async ({ page, actors, playwright }) => {
      const writes = await watchStorageWrites(page);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Leak ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} leak`, '27.00');
      const items = '27.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const calls = recordCheckout(page);
      const siteUrls: string[] = [];
      page.on('request', (request) => {
        if (request.url().startsWith(frontendUrl) || request.url().startsWith(apiUrl)) siteUrls.push(request.url());
      });
      const recipient = syntheticRecipient();

      let trackingNumber = '';
      let password = '';
      let placementId = '';
      let binding = '';
      await test.step('step 1: guest A places online and reaches the gateway', async () => {
        const ui = await openGuestCheckout(page, category.id, p, items);
        const body = await placeFromCheckout(page, ui, { recipient, guest: true });
        trackingNumber = body.order.trackingNumber;
        password = body.guestPassword!;
        placementId = calls.placements()[0].body!.placementId;
        binding = (await page.context().cookies(apiUrl + checkoutRoutes.guestOrders)).find((cookie) => cookie.name === bindingCookieName)?.value ?? '';
        expect(binding.length > 0, 'guest A holds a binding cookie').toBe(true);
        await expect(checkoutUi(page).placedHeading).toBeVisible();
        expect((await pressPay(page, total)).status()).toBe(201);
        await expectGatewayPage(page, total);
      });
      const initiation = calls.initiations()[0].initiation!;
      const gatewayUrl = page.url();
      const sessionKey = new URL(gatewayUrl).pathname.split('/').pop()!;
      const [attempt] = paymentAttempts(trackingNumber);
      const reference = attempt.merchantReference;

      await test.step('step 2: guest B posts A\'s exact body on its own binding and gets 404', async () => {
        const http = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          const csrf = await csrfToken(http);
          const bound = await http.post(`${apiUrl}${checkoutRoutes.guestBinding}`, { headers: { 'X-XSRF-TOKEN': csrf } });
          expect(bound.status(), 'guest B binding').toBe(204);
          await expectPaymentError(await initiate(http, paymentRoutes.guest, initiation, { csrf }), 404, 'NOT_FOUND');
        } finally {
          await http.dispose();
        }
        expect((await stub.callsFor([reference])).length, 'calls unchanged').toBe(1);
      });

      await test.step('step 3: storage, URLs, tables, the API log and the gateway call hold no payment secret', async () => {
        await page.goto(frontendUrl);
        for (const write of writes.filter(({ key }) => key === placementStorageKey)) {
          const parsed = JSON.parse(write.value) as Record<string, unknown>;
          expect(Object.keys(parsed).sort(), 'a placement record is exactly {v, placementId, mode}')
            .toEqual(['mode', 'placementId', 'v']);
          expect(parsed.v).toBe(1);
        }
        expect(await storedPlacement(page), 'cleared after the placement answer').toBeNull();

        const storageSecrets = ['ONLINE', initiation.attemptKey, gatewayUrl, sessionKey, trackingNumber, ...secretForms(password),
          total, recipient.recipientName, recipient.mobile, recipient.addressLine];
        const stored = await webStorageText(page);
        for (const [index, secret] of storageSecrets.entries()) {
          expect(writes.some(({ value }) => value.includes(secret)), `no storage write holds secret ${index}`).toBe(false);
          expect(stored.includes(secret), `site-origin web storage holds no secret ${index}`).toBe(false);
        }
        const urlSecrets = [initiation.attemptKey, gatewayUrl, sessionKey, trackingNumber, ...secretForms(password), reference];
        for (const [index, url] of siteUrls.entries()) {
          expect(urlSecrets.some((secret) => url.includes(secret)), `site URL ${index} carries no secret`).toBe(false);
        }

        expect(tablesContaining([trackingNumber]), 'positive control: the Tracking Number is in orders').toContain('orders');
        expect(tablesContaining([...secretForms(password), binding, storePassword()]), 'no table holds a secret').toEqual([]);

        const log = readFileSync(apiLogPath, 'utf8');
        expect(log.includes('HTTP response status='), 'positive control: the API log records responses').toBe(true);
        const logSecrets = [...secretForms(password), initiation.attemptKey, gatewayUrl, sessionKey, reference, binding,
          storePassword(), trackingNumber];
        for (const [index, secret] of logSecrets.entries()) {
          expect(log.includes(secret), `the API log holds no secret ${index}`).toBe(false);
        }

        const fields = JSON.stringify((await stub.callsFor([reference]))[0].fields);
        for (const [index, secret] of [...secretForms(password), binding, placementId, initiation.attemptKey].entries()) {
          expect(fields.includes(secret), `the gateway call holds no secret ${index}`).toBe(false);
        }
      });
    });
});
