import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCategory, expect, test, token } from './catalogSupport';
import { cartApi, seedCartProduct } from './cartSupport';
import {
  bindingCookieName, checkoutRoutes, checkoutTotal, expectPlacementResponse, secretForms, syntheticRecipient,
  tablesContaining, type PlacementBody,
} from './checkoutSupport';
import {
  awaitDeliveryState, captureDirectoryFiles, capturedMessages, notificationRowCounts, parseCapturedMessage,
} from './notificationStatus';
import { word } from './searchSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, grantRole, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 26 E2E-26-01: a guest Order on the packaged jar (`test` profile, `capture` provider, worker on) is sent by SMS
 * once, the captured SMS carries the Tracking Number and total but no form of the guest password, and a replay adds no
 * intent or delivery. API-only, so it runs on Chrome only. The guest and the Moderator use separate request contexts,
 * so the guest binding cookie and the staff session never share a cookie jar.
 *
 * Written test-first on 2026-12-07, before the backend: the Moderator's status read fails until the route exists.
 */
test.describe('E2E-26-01 guest Order notification', () => {
  test('E2E-26-01 a guest Order is sent by SMS through the capture provider, without the password',
    { tag: ['@t26', '@t26-T5', '@security', '@cross-25-26'] }, async ({ api, actors, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API-only: the browser engine is irrelevant, so Chrome only.');
      const admin = await actors('admin');
      const category = await createCategory(admin, `Notify ${token()}`);
      // Under 1,000 with the fee, so the total has no thousands separator in any message format.
      const product = await seedCartProduct(admin, category.id, `${word()} notify`, '41.00');
      const lines = [{ productId: product.id, quantity: 1 }];
      const quote = await cartApi(api).quote(lines);

      // Step 1: the guest, on its own request context, opens the binding and places one Order.
      const csrf = await api.get('/api/auth/csrf');
      expect(csrf.status(), 'the CSRF bootstrap').toBe(200);
      const { csrfToken } = await csrf.json() as { csrfToken: string };
      expect((await api.post(checkoutRoutes.guestBinding, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status(),
        'the guest binding').toBe(204);
      const binding = (await api.storageState()).cookies.find((cookie) => cookie.name === bindingCookieName)?.value;
      expect(binding, 'the guest binding cookie').toBeTruthy();
      const recipient = syntheticRecipient();
      const body: PlacementBody = {
        placementId: randomUUID(), paymentMethod: 'COD', lines, address: recipient,
        expectedTotal: checkoutTotal(quote.summary.items),
      };
      const place = () => api.post(checkoutRoutes.guestOrders, {
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken }, data: JSON.stringify(body),
      });
      const placed = await expectPlacementResponse(await place(),
        { status: 201, guest: true, absent: [recipient.mobile, recipient.addressLine] });
      const trackingNumber = placed.order.trackingNumber;
      const passwordForms = secretForms(placed.guestPassword!);

      // Step 2: a Moderator on a separate request context waits for the real scheduler to send the SMS.
      const staff = await playwright.request.newContext({ baseURL: apiUrl });
      try {
        const moderator = await registerThroughApi(staff);
        grantRole(moderator.username, 'MODERATOR');
        const signIn = async () => {
          const login = await staff.post('/api/auth/login', { data: { identifier: moderator.username, password: moderator.password } });
          expect(login.status(), 'the Moderator sign-in').toBe(200);
          return (await login.json() as { accessToken: string }).accessToken;
        };
        const sms = await awaitDeliveryState(signIn, trackingNumber, 'SMS', 'SENT', 15_000);
        expect(sms).toMatchObject({ state: 'SENT', attempts: 1, outcome: null, nextAttemptAt: null });
      } finally {
        await staff.dispose();
      }

      // Step 3: the capture files of this run.
      const directory = process.env[testNotificationCaptureVariable];
      expect(directory, 'the run capture directory from the test API setup').toBeTruthy();
      // The scan reads every file, a `.json.tmp` included, raw and normalized (upper case, letters and digits only),
      // so a password split by spaces, dots or line breaks is still found.
      const normalized = (text: string) => text.toUpperCase().replace(/[^0-9A-Z]/g, '');
      const canonicalPassword = normalized(placed.guestPassword!);
      for (const [index, file] of captureDirectoryFiles(directory!).entries()) {
        expect(passwordForms.some((form) => file.text.includes(form)), `capture file ${index} holds no password form`).toBe(false);
        expect(normalized(file.text).includes(canonicalPassword), `capture file ${index} holds no normalized password`)
          .toBe(false);
      }
      const ours = capturedMessages(directory!).filter((file) => file.text.includes(trackingNumber));
      expect(ours, 'exactly one capture file holds this Tracking Number').toHaveLength(1);
      const message = parseCapturedMessage(ours[0]);
      expect(message.channel).toBe('SMS');
      expect(message.recipient === recipient.mobile, 'the SMS goes to the Order delivery mobile').toBe(true);
      expect(message.text.includes(placed.order.summary.total), 'the SMS holds the Order total').toBe(true);

      // The database and the API log hold no password form; the Order's own row is the positive control.
      expect(tablesContaining([...passwordForms, binding!]), 'tables holding the password or binding').toEqual([]);
      expect(tablesContaining([trackingNumber]), 'positive control').toContain('orders');
      const log = readFileSync(apiLogPath, 'utf8');
      expect(log.includes('HTTP response status='), 'positive control: the API log has request lines').toBe(true);
      for (const [index, value] of [...passwordForms, recipient.mobile, `880${recipient.mobile.slice(1)}`, trackingNumber].entries()) {
        expect(log.includes(value), `secret ${index} is not in the API log`).toBe(false);
      }

      // Step 4: a replay adds no intent and no delivery.
      const before = notificationRowCounts(trackingNumber);
      expect(before).toEqual({ outbox: 1, deliveries: 1 });
      await expectPlacementResponse(await place(), { status: 200, guest: true });
      expect(notificationRowCounts(trackingNumber)).toEqual(before);
    });
});
