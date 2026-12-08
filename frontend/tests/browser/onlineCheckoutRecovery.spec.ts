import { randomUUID } from 'node:crypto';
import { AddressApi, syntheticAddress } from './addressSupport';
import { createCategory, expect, token } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, seedCartProduct, signInWithCart, test } from './cartSupport';
import {
  checkoutCopy, checkoutPath, checkoutTotal, checkoutUi, fillRecipient, isInitiationRequest, isPlacementRequest,
  loseCheckoutAnswer, lostBody, ready, recordCheckout, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import {
  expectGatewayPage, expectPaymentError, gatewayStub, initiate, initiationResponseWhere, openGuestCheckout, paymentAttempts,
  paymentCopy, paymentRoutes, paymentUi, placeFromCheckout, pressPay,
} from './paymentSupport';
import { ProfileApi } from './profileSupport';
import { copyText, word } from './searchSupport';
import { frontendUrl } from './testApi';

/**
 * Ticket 27 T5 recovery specs (E2E-27-03, 04): lost placement and initiation answers, Back from the gateway, an
 * uncertain initiation that keeps payment blocked and a refused one that retries with a new key. Lost answers are read
 * only by the test and never printed.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/checkout` has
 * no **Pay online** radio.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t27', '@t27-T5', ...extra] });

test.beforeEach(async () => { await gatewayStub().reset(); });

test.describe('E2E-27-03 lost answers and Back from the gateway', () => {
  test('E2E-27-03 lost placement and initiation answers replay the same Order and attempt; Back shows no Pay',
    t5('@recovery', '@cross-25-27'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Lost online ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} lost online`, '26.00');
      const items = '26.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);
      const pay = paymentUi(page);
      const recipient = syntheticRecipient();

      let trackingNumber = '';
      let placementId = '';
      await test.step('step 1: a lost ONLINE placement locks the form; after a reload Pay online replays it', async () => {
        await openGuestCheckout(page, category.id, p, items);
        await ui.payment.online.check();
        await fillRecipient(ui, recipient);
        const lose = await loseCheckoutAnswer(page, isPlacementRequest);
        await ui.placeOrder.click();
        await lose.arrived();
        await expect(ui.alert(checkoutCopy.failed)).toBeVisible();
        await expect(ui.tryAgain).toBeEnabled();
        await expect(ui.payment.online, 'the radios are disabled after an unknown outcome').toBeDisabled();
        await expect(ui.payment.cod).toBeDisabled();
        expect(lose.answers[0].status, 'the server created the Order').toBe(201);
        trackingNumber = lostBody(lose.answers[0]).order.trackingNumber;
        placementId = calls.placements()[0].body!.placementId;
        await lose.stop();
        await page.reload();
        await ready(ui, { items });
        const body = await placeFromCheckout(page, ui, { recipient, guest: true, status: 200 });
        expect(body.order.trackingNumber === trackingNumber, 'the same Tracking Number').toBe(true);
        expect(body.guestPassword, 'no password on a replay').toBeUndefined();
        expect(calls.placementIds(), 'the stored placement id is reused').toEqual([placementId]);
        expect(storedOrders({ placementIds: [placementId] }).length).toBe(1);
        await expect(pay.payNow(total), 'the replayed view offers Pay').toBeVisible();
        await expect(ui.passwordCode).toHaveCount(0);
      });

      let gatewayUrl = '';
      await test.step('step 2: a lost initiation answer; Try again sends the same body and opens the same session', async () => {
        const lose = await loseCheckoutAnswer(page, isInitiationRequest);
        await pay.payNow(total).click();
        await lose.arrived();
        expect(lose.answers[0].status, 'the server opened the attempt').toBe(201);
        gatewayUrl = String((JSON.parse(lose.answers[0].text) as { attempt: { gatewayUrl?: string } }).attempt.gatewayUrl);
        await lose.stop();
        await expect(pay.tryAgain).toBeVisible();
        const answered = initiationResponseWhere(page);
        await pay.tryAgain.click();
        expect((await answered).status(), 'the same key replays').toBe(200);
        await expectGatewayPage(page, total);
        expect(page.url() === gatewayUrl, 'the same /gateway/<sessionkey>').toBe(true);
        const sent = calls.initiations();
        expect(sent.length, 'two initiation requests').toBe(2);
        expect(calls.attemptKeys().length, 'one attemptKey value').toBe(1);
        expect(sent[0].initiation).toEqual(sent[1].initiation);
        const attempts = paymentAttempts(trackingNumber);
        expect(attempts.map((attempt) => attempt.state)).toEqual(['OPEN']);
        expect((await stub.callsFor([attempts[0].merchantReference])).length).toBe(1);
      });

      await test.step('step 3: Back from the gateway shows no Order placed view, password or Pay', async () => {
        await page.goBack();
        await expect.poll(() => page.url().startsWith(frontendUrl), 'back on the site').toBe(true);
        await expect(page.getByRole('main')).toBeVisible();
        await expect(ui.placedHeading).toHaveCount(0);
        await expect(ui.passwordCode).toHaveCount(0);
        await expect(pay.anyPay).toHaveCount(0);
        expect(storedOrders({ placementIds: [placementId] }).length).toBe(1);
        const attempts = paymentAttempts(trackingNumber);
        expect(attempts.length).toBe(1);
        expect((await stub.callsFor([attempts[0].merchantReference])).length).toBe(1);
      });
    });
});

test.describe('E2E-27-04 uncertain and refused initiation', () => {
  test('E2E-27-04 an uncertain initiation keeps payment blocked; a refused one retries with a new key',
    t5('@recovery', '@outage'), async ({ page, actors, api }) => {
      test.setTimeout(180_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Uncertain ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} uncertain`, '28.00');
      const book = await AddressApi.register(api);
      const customer = book.user;
      expect((await book.create(syntheticAddress({ isDefault: true }))).status()).toBe(201);
      const account = accountCartApi(api, customer);
      const lines = [{ productId: p.id, quantity: 1 }];
      const items = '28.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);
      const pay = paymentUi(page);

      let first = '';
      await test.step('step 1: an account Order placed online; the stub holds the next call', async () => {
        await account.seed(lines);
        await signInWithCart(page, customer);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items });
        first = (await placeFromCheckout(page, ui, { guest: false })).order.trackingNumber;
        await stub.script(['HOLD']);
      });

      await test.step('steps 2-3: a double click sends one initiation; the verifying notice takes focus', async () => {
        await expect(pay.payNow(total)).toBeVisible();
        await pay.payNow(total).dblclick();
        // Within the PT2S provider bound plus 3 seconds.
        await expect(pay.noticeTitle).toBeVisible({ timeout: 5_000 });
        await expect(pay.notice).toContainText(copyText(paymentCopy.dontPayAgain));
        expect(calls.initiations().length, 'exactly one initiation (busy state)').toBe(1);
        await expect.poll(() => pay.noticeHasFocus(), 'the notice has focus').toBe(true);
        await expect(pay.notice.getByRole('link', { name: paymentCopy.myOrders, exact: true }), 'one My orders link in the notice')
          .toHaveCount(1);
        await expect(pay.checkAgain).toBeVisible();
        await expect(pay.anyPay, 'no Pay').toHaveCount(0);
        await expect(pay.tryAgain, 'no Try again').toHaveCount(0);
        expect(paymentAttempts(first).map((attempt) => attempt.state)).toEqual(['UNKNOWN']);
      });

      await test.step('after release the row stays UNKNOWN; Check again replays VERIFYING with the same key', async () => {
        await stub.release();
        await expect.poll(async () => (await stub.calls()).held, 'the held call is released').toBe(0);
        expect(paymentAttempts(first).map((attempt) => attempt.state), 'a late gateway answer changes nothing')
          .toEqual(['UNKNOWN']);
        const answered = initiationResponseWhere(page);
        await pay.checkAgain.click();
        const response = await answered;
        expect(response.status()).toBe(200);
        expect((JSON.parse(await response.text()) as { attempt: { state: string } }).attempt.state).toBe('VERIFYING');
        expect(calls.attemptKeys().length, 'Check again sends the same attemptKey').toBe(1);
        await expect(pay.noticeTitle).toBeVisible();
        await expect(pay.checkAgain).toBeVisible();
        await expect(pay.anyPay).toHaveCount(0);
        const [attempt] = paymentAttempts(first);
        expect((await stub.callsFor([attempt.merchantReference])).length, 'still one gateway call').toBe(1);
      });

      await test.step('step 4: a new key for the same Order is PAYMENT_IN_PROGRESS with no call', async () => {
        const headers = await ProfileApi.forUser(api, customer).headers();
        const refused = await initiate(api, paymentRoutes.account,
          { trackingNumber: first, attemptKey: randomUUID(), expectedAmount: total }, { headers });
        await expectPaymentError(refused, 409, 'PAYMENT_IN_PROGRESS');
        const attempts = paymentAttempts(first);
        expect(attempts.length).toBe(1);
        expect((await stub.callsFor([attempts[0].merchantReference])).length).toBe(1);
      });

      await test.step('step 5: a refused initiation shows its message; Try again uses a new key and opens the gateway', async () => {
        await stub.script(['FAILED', 'SESSION']);
        await account.seed(lines);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items });
        const second = (await placeFromCheckout(page, ui, { guest: false })).order.trackingNumber;
        const refused = await pressPay(page, total);
        await expectPaymentError(refused, 503, 'PAYMENT_UNAVAILABLE');
        await expect(pay.message(paymentCopy.paymentUnavailable)).toBeVisible();
        await expect(pay.tryAgain).toBeVisible();
        const answered = initiationResponseWhere(page);
        await pay.tryAgain.click();
        expect((await answered).status(), 'a new attempt').toBe(201);
        await expectGatewayPage(page, total);
        const keys = new Set(calls.initiations().filter((call) => call.initiation?.trackingNumber === second)
          .map((call) => call.initiation?.attemptKey));
        expect(keys.size, 'Try again after PAYMENT_UNAVAILABLE sends a different attemptKey').toBe(2);
        const attempts = paymentAttempts(second);
        expect(attempts.map((attempt) => attempt.state)).toEqual(['NOT_OPENED', 'OPEN']);
        expect(attempts[0].merchantReference === attempts[1].merchantReference, 'a new reference').toBe(false);
        expect((await stub.callsFor(attempts.map((attempt) => attempt.merchantReference))).length).toBe(2);
      });
    });
});
