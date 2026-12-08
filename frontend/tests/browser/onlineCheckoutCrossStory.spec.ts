import { ApiSession } from './apiSession';
import { createCategory, expect, staffContext, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import {
  checkoutRoutes, checkoutTotal, checkoutUi, expectPlacementResponse, fillRecipient, isPlacementRequest, loseCheckoutAnswer,
  lostBody,
  openGuestPlacement, orderIdOf, placeAccountOrderThroughApi, placementResponseWhere, recordCheckout, secretForms,
  storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { expectTracked, expectTrackedView, trackOrder } from './guestTrackingSupport';
import { awaitDeliveryState, capturedMessages } from './notificationStatus';
import {
  expectAttemptAnswer, gatewayStub, initiate, initiationBody, openGuestCheckout, paymentAttempts, paymentRoutes,
  paymentUi,
} from './paymentSupport';
import { ProfileApi } from './profileSupport';
import { word } from './searchSupport';
import {
  confirmInPage, expectStaffDetailResponse, onlinePaymentCellText, openStaffDetail, queueUi, signInFor, staffDetailUi,
  staffOrdersApi, staffOrdersCopy, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, grantRole, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 27 T5 cross-story specs (E2E-27-09, 10): an online Order read back through placement replay (Ticket 25), the
 * placement SMS (Ticket 26), guest tracking (Ticket 30) and staff review and confirmation (Ticket 34). Lookup budget:
 * one guest lookup for E2E-27-09's Order. No Tracking Number, password or reference is printed.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the online
 * placement is refused (`400`, `paymentMethod` admits only `COD`).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t27', '@t27-T5', '@cross-25-27', ...extra] });

test.beforeEach(async () => { await gatewayStub().reset(); });

test.describe('E2E-27-09 cross-story read-back', () => {
  test('E2E-27-09 an online guest Order replays as ONLINE, sends the online SMS and tracks as Online payment',
    t5('@cross-26-27', '@cross-30-27'), async ({ page, actors, playwright }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Read back ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} read back`, '33.00');
      const lines = [{ productId: p.id, quantity: 1 }];

      let trackingNumber = '';
      let password = '';
      let placedAt = '';
      let total = '';
      let reference = '';
      await test.step('steps 1-2: place ONLINE through the API, initiate on that context, then replay the placement', async () => {
        const placed = await openGuestPlacement(playwright, lines, syntheticRecipient(), 'ONLINE');
        try {
          trackingNumber = placed.answer.order.trackingNumber;
          password = placed.answer.guestPassword!;
          placedAt = placed.answer.order.placedAt;
          total = placed.answer.order.summary.total;
          const opened = await initiate(placed.http, paymentRoutes.guest, initiationBody(trackingNumber, total),
            { csrf: placed.csrf });
          await expectAttemptAnswer(opened, { status: 201, state: 'OPEN', amount: total });
          const replay = await placed.http.post(`${apiUrl}${checkoutRoutes.guestOrders}`, {
            headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': placed.csrf },
            data: JSON.stringify(placed.body),
          });
          const replayed = await expectPlacementResponse(replay, { status: 200, guest: true, method: 'ONLINE' });
          expect(replayed.guestPassword, 'no password on a replay').toBeUndefined();
        } finally {
          await placed.http.dispose();
        }
        reference = paymentAttempts(trackingNumber)[0].merchantReference;
      });

      await test.step('step 3: the placement SMS is SENT with the online copy and the total', async () => {
        const staff = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          const moderator = await registerThroughApi(staff);
          grantRole(moderator.username, 'MODERATOR');
          await awaitDeliveryState(signInFor(moderator), trackingNumber, 'SMS', 'SENT', 15_000);
        } finally {
          await staff.dispose();
        }
        const directory = process.env[testNotificationCaptureVariable];
        expect(directory, 'the run capture directory').toBeTruthy();
        const ours = capturedMessages(directory!).filter((file) => file.text.includes(trackingNumber));
        expect(ours.length, 'exactly one capture file holds this Tracking Number').toBe(1);
        const text = ours[0].text;
        expect(text.includes(total), 'the SMS holds the total').toBe(true);
        expect(text.includes('to be paid online'), 'the online copy').toBe(true);
        expect(/cash on delivery/i.test(text), 'no cash-on-delivery copy').toBe(false);
        expect(secretForms(password).some((form) => text.includes(form)), 'no password form').toBe(false);
      });

      await test.step('step 4: /track shows Online payment and no attempt data', async () => {
        await page.goto('/track');
        const stored = storedOrders({ trackingNumbers: [trackingNumber] })[0];
        await expectTracked(await trackOrder(page, trackingNumber, password), stored, placedAt);
        await expectTrackedView(page, stored, placedAt);
        const text = await page.getByRole('main').innerText();
        for (const [index, value] of [reference, 'VERIFYING', 'NOT_OPENED', '/gateway/'].entries()) {
          expect(text.includes(value), `the tracked view holds no attempt value ${index}`).toBe(false);
        }
      });
    });
});

test.describe('E2E-27-10 staff review of an online Order', () => {
  test('E2E-27-10 a Moderator reviews and confirms an online Order; a guest replay after a confirm still offers Pay',
    t5('@cross-34-27'), async ({ page, browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Staff online ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} staff online`, '34.00');
      const stub = gatewayStub();
      const customer = await registerThroughApi(api);
      const recipient = syntheticRecipient();

      let trackingNumber = '';
      let reference = '';
      await test.step('step 1: a Customer places ONLINE through the API and opens an attempt', async () => {
        const placed = await placeAccountOrderThroughApi(api, customer, [{ productId: p.id, quantity: 1 }], recipient, 'ONLINE');
        trackingNumber = placed.order.trackingNumber;
        const headers = await ProfileApi.forUser(api, customer).headers();
        const opened = await initiate(api, paymentRoutes.account, initiationBody(trackingNumber, placed.order.summary.total),
          { headers });
        await expectAttemptAnswer(opened, { status: 201, state: 'OPEN', amount: placed.order.summary.total });
        reference = paymentAttempts(trackingNumber)[0].merchantReference;
      });

      const m = await staffContext(browser, 'moderator');
      try {
        await test.step('steps 2-3: the queue says Online; the detail says Online payment; the dialog uses the online body', async () => {
          const queue = queueUi(m.page);
          await queue.open();
          await queue.showRow(trackingNumber, 'PLACED');
          await expect(queue.paymentCell(trackingNumber)).toHaveText(onlinePaymentCellText);
          const orderId = orderIdOf(trackingNumber);
          await openStaffDetail(m.page, orderId, storedOrderOf(trackingNumber));
          const detail = staffDetailUi(m.page);
          await expect(detail.metaFor('ONLINE')).toBeVisible();
          await expect(detail.main).not.toContainText(staffOrdersCopy.cashOnDelivery);
          await detail.open(detail.payment);
          await expect(detail.payment).toContainText(staffOrdersCopy.onlinePaymentState);
          const answer = await confirmInPage(m.page, staffOrdersCopy.confirmBodyOnline);
          const confirmed = await expectStaffDetailResponse(answer, storedOrderOf(trackingNumber), { id: orderId });
          expect(confirmed.status).toBe('CONFIRMED');
          // The Customer's confirmation email, read by the Moderator (Ticket 34).
          await awaitDeliveryState(signInFor(m.user), trackingNumber, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_CONFIRMED');
          expect(paymentAttempts(trackingNumber).map((attempt) => attempt.state), 'the attempt is unchanged').toEqual(['OPEN']);
          expect((await stub.callsFor([reference])).length).toBe(1);
        });
      } finally {
        await m.context.close();
      }

      await test.step('step 4: a guest replay after a staff confirm answers CONFIRMED ONLINE and still offers Pay', async () => {
        const items = '34.00';
        const total = checkoutTotal(items);
        const calls = recordCheckout(page);
        const ui = await openGuestCheckout(page, category.id, p, items);
        await ui.payment.online.check();
        const recipient = syntheticRecipient();
        await fillRecipient(ui, recipient);
        const lose = await loseCheckoutAnswer(page, isPlacementRequest);
        await ui.placeOrder.click();
        await lose.arrived();
        await lose.stop();
        await expect(ui.tryAgain).toBeEnabled();
        const guestTracking = lostBody(lose.answers[0]).order.trackingNumber;
        const moderator = await registerThroughApi(api);
        grantRole(moderator.username, 'MODERATOR');
        const session = await ApiSession.signIn(moderator);
        try {
          const confirm = await staffOrdersApi(session).confirm(orderIdOf(guestTracking), 0);
          expect(confirm.status(), 'the staff confirm').toBe(200);
        } finally {
          await session.dispose();
        }
        const answered = placementResponseWhere(page);
        await ui.tryAgain.click();
        const replay = await expectPlacementResponse(await answered, { status: 200, guest: true, method: 'ONLINE',
          orderStatus: 'CONFIRMED' });
        expect(replay.order.trackingNumber === guestTracking, 'the same Order').toBe(true);
        await expect(checkoutUi(page).placedHeading).toBeVisible();
        await expect(paymentUi(page).payNow(total)).toBeVisible();
        await expect(ui.passwordCode).toHaveCount(0);
        expect(storedOrders({ trackingNumbers: [guestTracking] }).length).toBe(1);
        expect(calls.placementIds().length).toBe(1);
        expect(paymentAttempts(guestTracking).length, 'no attempt for the guest Order').toBe(0);
        expect((await stub.callsForRecipient(recipient.recipientName)).length, 'no call for the guest Order').toBe(0);
      });
    });
});
