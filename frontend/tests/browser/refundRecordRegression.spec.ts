import { readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Request } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import { collectionUi, openCollectionDetail } from './codCollectionSupport';
import { dateOffset, dhakaToday } from './discountSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { expectOpened, guestTrackingRoutes, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder } from './manualReviewSupport';
import {
  failedListTrackingNumbers, messageUi, seedDeliveryOutcome, statusLabels,
} from './notificationFailuresSupport';
import { detailResponseWhere, expectSame, holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  dhakaDay, accountSender, approvedCustomer, approvedPayment, approvedRefund, collectedMoney, countRefundCommands, expectedRecord,
  isRefundRecordRequest, logSecretAmount, markupRefundReference, moveCollectionBack, openCustomerOrder, outboxRefundEvents,
  recordRefundUi, recordedPayment, recordedRefund, recordedRows, refundApi, refundCopy, refundDateLabel,
  refundEventCounts, refundRecordBody, refundRequestUi, refundRoutes, refundRows, refundableOrder, refundedCustomer,
  refundedPaymentExpectation, reloadGuestOrder, seedRecordProducts, staffRefundUi, syntheticDecisionReason, syntheticRefundNote,
  syntheticRefundReason, syntheticRefundReference, trackWithRefund, reviewResponseWhere, guestSender,
} from './refundSupport';
import {
  expectStaffError, isStaffDetailRequest, orderEventCounts, orderVersion, staffDetailResponseWhere, staffOrderRoutes,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 36 T6 regression, security and recovery specs (E2E-36-04, 10…13). Staff queues are global, so every test names
 * its Orders by Tracking Number. No Tracking Number, id, password, recipient, amount, reference or note is written to a
 * title or message. No bare `page.reload()`; loads that show data go through the page objects or `settledGoto` (they wait
 * for the network first), and only refusal checks (wrong actors in E2E-36-11) use a bare `page.goto()`.
 *
 * Written test-first on 2026-12-14. Before the feature each test fails at its first positive control: the record route
 * answers 404 and the staff detail has no **Record refund sent**.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t36', '@t36-T6', ...extra] });
const json = { 'Content-Type': 'application/json' };

/** What a refused or replayed request must never change: collected money, version, requests, Refunds and notices. */
function untouched(trackingNumber: string) {
  return {
    money: collectedMoney(trackingNumber), version: orderVersion(trackingNumber), rows: refundRows(trackingNumber),
    recorded: recordedRows(trackingNumber), events: orderEventCounts(trackingNumber), refundEvents: outboxRefundEvents(trackingNumber),
  };
}

/** The body of an error answer without its `requestId`, so two refusals can be compared. */
async function strip(response: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  const { requestId, ...rest } = await response.json() as Record<string, unknown>;
  expect(typeof requestId, 'a correlation id').toBe('string');
  return rest;
}

/** The Order routes whose every answer is `no-store` (implementation plan section 4: staff, account and guest reads). */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;

/** Records the path and `Cache-Control` of every Order answer any page of `contexts` receives. */
function recordOrderCaching(contexts: BrowserContext[]): { path: string; cacheControl: string | undefined }[] {
  const answers: { path: string; cacheControl: string | undefined }[] = [];
  for (const context of contexts) {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'OPTIONS' || !orderAnswer.test(url.pathname)) return;
      answers.push({ path: url.pathname, cacheControl: response.headers()['cache-control'] });
    });
  }
  return answers;
}

test.describe('E2E-36-04 R1 and the void copy', () => {
  test('E2E-36-04 a recorded Refund returns the request button and blocks the void; the collected money never moves',
    t6('@regression', '@cross-35-36', '@cross-42-36'), async ({ browser, actors, api }) => {
      test.setTimeout(480_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record regression');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const b = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = b.amount;
      const today = day.today;
      const money = collectedMoney(b.trackingNumber);
      const firstReference = syntheticRefundReference();
      const secondReference = syntheticRefundReference();
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const record = recordRefundUi(m.page);
      const refund = staffRefundUi(m.page);
      try {
        const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), b, b, { amount: '200.00' });

        await test.step('K reloads: "approved, not sent yet", no Refunded row, no button', async () => {
          await openCustomerOrder(kPage.page, b, approvedCustomer(payable, approval));
          await expect(ui.chipApproved('200.00')).toBeVisible();
          await ui.expectNoRefundedRow();
          await expect(ui.requestButton).toHaveCount(0);
        });

        await test.step('M sees the voiding blocked by the approval, then records 200.00', async () => {
          await openCollectionDetail(m.page, b, approvedPayment(approval));
          await collectionUi(m.page).openPayment();
          await expect(refund.voidLine).toBeVisible();
          await record.open();
          const answer = await record.record({ reference: firstReference }, '200.00');
          expect(answer.status(), 'the record is accepted').toBe(200);
          await expect(record.recordedNotice).toBeVisible();
        });

        const first = expectedRecord(approval, m.user.username, { amount: '200.00', refundedOn: today, reference: firstReference });
        await test.step('K reloads: "Refunded · ৳200.00" and Request a refund is back; M\'s Void line says a refund was recorded', async () => {
          await openCustomerOrder(kPage.page, b, refundedCustomer(payable, first, approval.reason));
          await expect(ui.chipRefunded('200.00')).toBeVisible();
          await ui.expectRefundedRow('200.00');
          await expect(ui.requestButton).toBeVisible();
          await openCollectionDetail(m.page, b, recordedPayment(payable, first), { reload: true });
          await collectionUi(m.page).openPayment();
          await expect(refund.refundedVoidLine).toBeVisible();
          await expect(refund.voidLine, 'the approval line is gone').toHaveCount(0);
          await expect(refund.voidButton).toHaveCount(0);
          expectSame(collectedMoney(b.trackingNumber), money, 'the collected money is unchanged (R1)');
        });

        const reason = syntheticRefundReason();
        await test.step('K asks again (API): M\'s Approve shows the reworded note; M approves and records the rest in full', async () => {
          await accountSender(kSession)(b, reason, {
            paid: payable, refunded: '200.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason },
          });
          await openCollectionDetail(m.page, b, refundedPaymentExpectation(payable, payable, {
            refunded: '200.00', openRefund: '840.00', refundable: '0.00', refunds: [
              ...first.entries,
              { source: 'CUSTOMER', state: 'PENDING_REVIEW', requestedAmount: '840.00', customerReason: reason, approvedAmount: null,
                decisionReason: null, decidedBy: null },
            ],
          }), { reload: true });
          await refund.openReview();
          await refund.approveRadio.check();
          await expect(refund.note(refundCopy.approveNote)).toBeVisible();
          await refund.amount.fill('840.00');
          await refund.reason.fill(syntheticDecisionReason());
          const reviewed = reviewResponseWhere(m.page);
          await refund.approveButton('840.00').click();
          expect((await reviewed).status(), 'the second approval is accepted').toBe(200);
          await expect(refund.dialog).toBeHidden();
          await expect(record.recordButton).toBeVisible();
          await record.open();
          const answer = await record.record({ reference: secondReference }, '840.00');
          expect(answer.status(), 'the rest is recorded').toBe(200);
          await expect(record.recordedNotice).toBeVisible();
          await record.staff.expectTotals({ completed: payable, open: '0.00', refundable: '0.00' });
        });

        await test.step('K reloads: everything is refunded and the button is gone; the money is unchanged', async () => {
          await openCustomerOrder(kPage.page, b, {
            paid: payable, refunded: payable, canRequestRefund: false,
            refund: { state: 'REFUNDED', amount: '840.00', reason, refundedOn: today },
          });
          await expect(ui.chipRefunded('840.00')).toBeVisible();
          await ui.expectRefundedRow(payable);
          await expect(ui.requestButton).toHaveCount(0);
          expectSame(collectedMoney(b.trackingNumber), money, 'the collected money is unchanged (R1)');
          expect(recordedRows(b.trackingNumber).map((row) => row.amount), 'two Refunds, oldest first').toEqual(['200.00', '840.00']);
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
        day.assertSameDay();
      }
    });
});

test.describe('E2E-36-10 double press, lost answers and failures', () => {
  test('E2E-36-10 one record per press; a lost answer says it went through; a failure before or after the server is recoverable',
    t6('@regression', '@concurrency', '@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(600_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record recovery');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const today = day.today;
      const orders = [];
      for (let index = 0; index < 6; index += 1) {
        const order = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
        orders.push({ order, approval: await approvedRefund(mSession, m.user.username, accountSender(kSession), order, order, { amount: '200.00' }) });
      }
      const [b1, b2, b3, b4, b5, b6] = orders;
      moveCollectionBack(b6.order.trackingNumber, 3);
      const yesterday = dateOffset(today, -1);
      const record = recordRefundUi(m.page);
      const commands = countRefundCommands(m.page);
      const reference = syntheticRefundReference();
      const note = syntheticRefundNote();
      const recordPath = (url: URL) => url.origin === apiUrl && /\/refund\/record$/.test(url.pathname);
      const serverError = { status: 500, contentType: 'application/json',
        json: { code: 'INTERNAL_ERROR', message: 'Unused server diagnostic', requestId: 'synthetic-record-error' } };
      const open = async (target: typeof b1) => {
        await openCollectionDetail(m.page, target.order, approvedPayment(target.approval));
        await record.open();
        await record.fill({ reference, note });
      };
      try {
        await test.step('(a) a held record disables the primary; a double press sends one request and writes one Refund', async () => {
          await open(b1);
          const release = await holdNext(m.page, isRefundRecordRequest);
          const sent = m.page.waitForRequest((request) => isRefundRecordRequest(new URL(request.url()), request.method()));
          await record.primary('200.00').dblclick();
          await sent;
          await expect(record.primary('200.00'), 'disabled while held').toBeDisabled();
          release();
          await expect(record.recordedNotice).toBeVisible();
          await expect.poll(() => commands.sent('record'), 'one record request').toBe(1);
          expect(recordedRows(b1.order.trackingNumber).length, 'one Refund').toBe(1);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(b) a lost answer: the page reloads and says "Your refund record went through."; a resend is 409; one Refund, one notice', async () => {
          await open(b2);
          const stale = orderVersion(b2.order.trackingNumber);
          const answers = await loseFirstResponse(m.page, isRefundRecordRequest);
          const reread = staffDetailResponseWhere(m.page);
          await record.primary('200.00').click();
          await reread;
          await expect(record.wentThroughAlert).toBeVisible();
          await expect(record.staff.wentThroughAlert, 'the record went through, not "decision"').toHaveCount(0);
          await expect(record.dialog).toBeHidden();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await expect.poll(() => commands.sent('record'), 'one more record request').toBe(2);
          await expectStaffError(await refundApi(mSession).record(b2.order.orderId, refundRecordBody({
            version: stale, amount: '200.00', refundedOn: today, reference,
          })), 409, 'STALE_UPDATE');
          expect(recordedRows(b2.order.trackingNumber).length, 'one Refund').toBe(1);
          expectSame(refundEventCounts(b2.order.trackingNumber), { REFUND_APPROVED: 1, REFUND_COMPLETED: 1, REFUND_REQUESTED: 1 },
            'one notice per step');
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) a request that fails before the server: the dialog stays open with its values; nothing stored; a second press records once', async () => {
          await open(b3);
          const release = await holdNext(m.page, isRefundRecordRequest);
          const reread = staffDetailResponseWhere(m.page);
          await record.primary('200.00').click();
          release(true);
          await reread;
          await expect(record.alerts.filter({ hasText: /\S/ }).first()).toBeVisible();
          await expect(record.dialog, 'the uncertain failure is not the invalid-input message')
            .not.toContainText(refundCopy.recordBadRequest);
          await expect(record.dialog, 'the dialog stays open').toBeVisible();
          await expect(record.amount).toHaveValue('200.00');
          await expect(record.reference).toHaveValue(reference);
          await expect(record.note).toHaveValue(note);
          expect(recordedRows(b3.order.trackingNumber).length, 'nothing stored').toBe(0);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
          const answer = await record.press('200.00');
          expect(answer.status(), 'the second press is accepted').toBe(200);
          expect(recordedRows(b3.order.trackingNumber).length, 'recorded once').toBe(1);
        });

        await test.step('(d1) a 500 that never reached the server: the dialog stays open; nothing stored; a second press records once', async () => {
          await open(b4);
          await m.page.route(recordPath, (route) => route.fulfill(serverError));
          const reread = staffDetailResponseWhere(m.page);
          await record.primary('200.00').click();
          await reread;
          await expect(record.alerts.filter({ hasText: /\S/ }).first()).toBeVisible();
          await expect(record.dialog).toBeVisible();
          await expect(record.dialog, 'the uncertain failure is not the invalid-input message')
            .not.toContainText(refundCopy.recordBadRequest);
          await expect(record.reference).toHaveValue(reference);
          expect(recordedRows(b4.order.trackingNumber).length, 'nothing stored').toBe(0);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
          expect((await record.press('200.00')).status(), 'the second press is accepted').toBe(200);
          expect(recordedRows(b4.order.trackingNumber).length, 'recorded once').toBe(1);
        });

        await test.step('(d2) a 500 after the server committed: the reload says "Your refund record went through."; one Refund', async () => {
          await open(b5);
          await m.page.route(recordPath, async (route) => {
            await route.fetch();
            await route.fulfill(serverError);
          });
          const reread = staffDetailResponseWhere(m.page);
          await record.primary('200.00').click();
          await reread;
          await expect(record.wentThroughAlert).toBeVisible();
          await expect(record.dialog).toBeHidden();
          expect(recordedRows(b5.order.trackingNumber).length, 'one Refund').toBe(1);
          expectSame(refundEventCounts(b5.order.trackingNumber), { REFUND_APPROVED: 1, REFUND_COMPLETED: 1, REFUND_REQUESTED: 1 },
            'one notice per step');
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(e) a 400 answer: the dialog stays open with the invalid-input message and the typed values; nothing stored', async () => {
          await open(b6);
          await record.fill({ date: yesterday });
          await m.page.route(recordPath, (route) => route.fulfill({
            status: 400, contentType: 'application/json',
            json: { code: 'INVALID_REQUEST', message: 'Unused server diagnostic', requestId: 'synthetic-record-invalid' },
          }));
          let rereads = 0;
          const countReread = (request: Request) => {
            if (isStaffDetailRequest(new URL(request.url()), request.method())) rereads += 1;
          };
          m.page.on('request', countReread);
          const answered = m.page.waitForResponse((response) => isRefundRecordRequest(new URL(response.url()),
            response.request().method()));
          await record.primary('200.00').click();
          expect((await answered).status(), 'the routed 400').toBe(400);
          await expect(record.alerts.filter({ hasText: refundCopy.recordBadRequest }), 'the general invalid-input message')
            .toHaveText(refundCopy.recordBadRequest);
          await expect(record.dialog).toBeVisible();
          m.page.off('request', countReread);
          expect(rereads, 'a 400 is certain: no reload of the detail').toBe(0);
          await expect(record.date, 'the non-default date is kept').toHaveValue(yesterday);
          await expect(record.amount).toHaveValue('200.00');
          await expect(record.reference).toHaveValue(reference);
          await expect(record.note).toHaveValue(note);
          expect(recordedRows(b6.order.trackingNumber).length, 'nothing stored').toBe(0);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });
      } finally {
        await m.context.close();
        day.assertSameDay();
      }
    });
});

test.describe('E2E-36-11 wrong actors and own Order', () => {
  test('E2E-36-11 L, signed-out callers, K, D1, a demoted Moderator and the Order\'s own staff record nothing; A records once',
    t6('@security', '@cross-03-36', '@cross-08-36'), async ({ browser, actors, api }) => {
      test.setTimeout(480_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record authority');
      const k = await registerThroughApi(api);
      const l = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const m2 = await apiStaff(api, 'MODERATOR');
      const s = await apiStaff(api, 'MODERATOR');
      const adm = await staffContext(browser, 'admin');
      const kSession = await ApiSession.signIn(k);
      const lSession = await ApiSession.signIn(l);
      const a = await refundableOrder(m2.session, await plainOrder(api, k, products), d1);
      const own = await refundableOrder(m2.session, await plainOrder(api, s.user, products), d1);
      const today = day.today;
      const approval = await approvedRefund(m2.session, m2.user.username, accountSender(kSession), a, a, { amount: '200.00' });
      const ownApproval = await approvedRefund(m2.session, m2.user.username, accountSender(s.session), own, own, { amount: '200.00' });
      const reference = syntheticRefundReference();
      const body = (version: number) => refundRecordBody({ version, amount: '200.00', refundedOn: today, reference });
      const before = untouched(a.trackingNumber);
      const m2Id = (await findUser(owner.session, m2.user.username)).id;
      const lPage = await userContext(browser, l);
      try {
        await test.step('(1) L opens A: the same not-found view as a random id; L\'s record is 403 and writes nothing', async () => {
          const missing = detailResponseWhere(lPage.page);
          await lPage.page.goto(`/account/orders/${randomUUID()}`);
          expect((await missing).status(), 'a random id answers 404').toBe(404);
          const random = await lPage.page.getByRole('main').innerText();
          const foreign = detailResponseWhere(lPage.page);
          await lPage.page.goto(`/account/orders/${a.orderId}`);
          expect((await foreign).status(), 'a foreign Order answers 404').toBe(404);
          expect(await lPage.page.getByRole('main').innerText(), 'the same not-found view as a random id').toBe(random);
          await expectStaffError(await refundApi(lSession).record(a.orderId, body(orderVersion(a.trackingNumber))), 403, 'ACCESS_DENIED');
          expectSame(untouched(a.trackingNumber), before, 'nothing was recorded');
        });

        await test.step('(2) signed out: /staff/orders goes to sign-in and the record answers 401', async () => {
          const context = await browser.newContext({ baseURL: frontendUrl });
          try {
            const page = await context.newPage();
            const staffCalls: string[] = [];
            page.on('request', (request) => {
              if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
            });
            await page.goto(staffOrderRoutes.queuePage);
            await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
            expect(staffCalls, 'no staff request while signed out').toEqual([]);
          } finally {
            await context.close();
          }
          const text = JSON.stringify(body(orderVersion(a.trackingNumber)));
          await expectStaffError(await refundApi(m2.session).raw('POST', refundRoutes.record(a.orderId), text, json, null), 401,
            'AUTHENTICATION_REQUIRED');
          await expectStaffError(await refundApi(m2.session).raw('POST', refundRoutes.record(a.orderId), text,
            { ...json, Authorization: 'Bearer not-a-token' }, null), 401, 'AUTHENTICATION_REQUIRED');
          expectSame(untouched(a.trackingNumber), before, 'nothing was recorded');
        });

        await test.step('(3) K and D1 are sent away from /staff/orders and the API answers 403', async () => {
          for (const [user, who] of [[k, 'the Customer'], [d1.user, 'the DeliveryPerson']] as const) {
            const visitor = await userContext(browser, user, null);
            try {
              const staffCalls: string[] = [];
              visitor.page.on('request', (request) => {
                if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
              });
              await expect(visitor.page, `${who} is signed in`).not.toHaveURL(/\/sign-in/);
              await visitor.page.goto(staffOrderRoutes.queuePage);
              await expect(visitor.page, `${who} is sent to the account page`).toHaveURL('/account');
              expect(staffCalls, `no staff request for ${who}`).toEqual([]);
            } finally {
              await visitor.context.close();
            }
          }
          for (const session of [kSession, d1.session]) {
            await expectStaffError(await refundApi(session).record(a.orderId, body(orderVersion(a.trackingNumber))), 403, 'ACCESS_DENIED');
          }
          expectSame(untouched(a.trackingNumber), before, 'nothing was recorded');
        });

        const m2Page = await userContext(browser, m2.user, null);
        const m2Record = recordRefundUi(m2Page.page);
        let demoted = false;
        try {
          await test.step('(4) M2 opens Record refund sent and fills it; the Super Admin demotes M2; the record answers 401 and goes to sign-in', async () => {
            await openCollectionDetail(m2Page.page, a, approvedPayment(approval));
            await m2Record.open();
            await m2Record.fill({ reference });
            await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
            demoted = true;
            const statuses: number[] = [];
            m2Page.page.on('response', (response) => {
              if (isRefundRecordRequest(new URL(response.url()), response.request().method())) statuses.push(response.status());
            });
            await m2Record.primary('200.00').click();
            await expect(m2Page.page, 'the revoked session goes to sign-in').toHaveURL(/\/sign-in(?:\?|$)/);
            expect(statuses.length > 0 && statuses.every((status) => status === 401), 'every record answer is 401, not 403').toBe(true);
            expect(recordedRows(a.trackingNumber).length, 'nothing recorded').toBe(0);
          });
        } finally {
          if (demoted) await changeRole(owner.session, m2Id, 'MODERATOR', (await readUserRoles(owner.session, m2Id)).rolesVersion);
          await m2Page.context.close();
        }

        const sPage = await userContext(browser, s.user, null);
        const sRecord = recordRefundUi(sPage.page);
        try {
          await test.step('(5) S opens the Order S placed: the muted line and no Record refund sent; S\'s and D1\'s crafted record answer the same 403', async () => {
            await openCollectionDetail(sPage.page, own, refundedPaymentExpectation(own.amount, own.amount, {
              refunded: '0.00', openRefund: '200.00', refundable: '840.00', ownOrder: true, refunds: ownApproval.entries,
            }));
            await expect(sRecord.staff.ownOrderLine).toBeVisible();
            await expect(sRecord.anyRecord, 'no Record refund sent control on one\'s own Order').toHaveCount(0);
            const ownBefore = untouched(own.trackingNumber);
            const request = () => refundRecordBody({
              version: orderVersion(own.trackingNumber), amount: '200.00', refundedOn: today, reference,
            });
            const fromS = await refundApi(s.session).record(own.orderId, request());
            const fromD = await refundApi(d1.session).record(own.orderId, request());
            await expectStaffError(fromS, 403, 'ACCESS_DENIED');
            await expectStaffError(fromD, 403, 'ACCESS_DENIED');
            expectSame(await strip(fromS), await strip(fromD), 'S\'s body equals D1\'s apart from requestId');
            expectSame(untouched(own.trackingNumber), ownBefore, 'nothing was recorded');
          });
        } finally {
          await sPage.context.close();
        }

        await test.step('(6) A records once: one Refund, by A', async () => {
          const record = recordRefundUi(adm.page);
          await openCollectionDetail(adm.page, a, approvedPayment(approval));
          await record.open();
          const answer = await record.record({ reference }, '200.00');
          expect(answer.status(), 'A\'s record is accepted').toBe(200);
          expectSame(recordedRows(a.trackingNumber).map((row) => [row.amount, row.recordedBy]), [['200.00', adm.user.username]],
            'one Refund, by A');
        });
      } finally {
        await lPage.context.close();
        await adm.context.close();
        await owner.session.dispose();
        day.assertSameDay();
      }
    });
});

test.describe('E2E-36-12 privacy', () => {
  test('E2E-36-12 evidence stays on the staff detail: markup renders as text; no value in URLs, titles, storage, console or logs',
    t6('@security', '@cross-03-36', '@cross-08-36'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const day = dhakaDay();
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record privacy');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const [ra, rg] = [syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` }), syntheticRecipient()];
      const a = await refundableOrder(mSession, await plainOrder(api, k, products, ra), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
      const g = await refundableOrder(mSession, gPlaced, d1);
      const today = day.today;
      moveCollectionBack(a.trackingNumber, 3);
      moveCollectionBack(g.trackingNumber, 3);
      const twoDaysBack = dateOffset(today, -2);
      const approved = logSecretAmount('386.17');
      const recorded = logSecretAmount('271.35');
      const payable = logSecretAmount(a.amount);
      const markup = markupRefundReference();
      const guestMarkup = markupRefundReference();
      const lineBreakNote = `${injection.categoryName}\nSecond line ${syntheticRefundNote()}`;
      const accountApproval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: approved });
      const guestApproval = await (async () => {
        const context = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          await expectOpened(await trackingApi(context).lookup({ trackingNumber: gPlaced.trackingNumber, password: gPlaced.password }));
          return await approvedRefund(mSession, m.user.username, guestSender(context), gPlaced, g, { amount: approved });
        } finally {
          await context.dispose();
        }
      })();
      const guestRecorded = await recordedRefund(mSession, m.user.username, g, guestApproval,
        { amount: recorded, refundedOn: twoDaysBack, reference: guestMarkup, note: lineBreakNote });
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const gPage = await guest.newPage();
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(kPage.page);
      const guestRecordedPage = recordPage(gPage);
      const caching = recordOrderCaching([m.context, kPage.context, guest]);
      const staffWatch = watchForInjection(m.page);
      const customerWatch = watchForInjection(kPage.page);
      const guestWatch = watchForInjection(gPage);
      const record = recordRefundUi(m.page);
      const ui = refundRequestUi(kPage.page);
      const guestUi = refundRequestUi(gPage);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        const done = await test.step('M records 271.35 of 386.17 with a markup reference and a line-break note dated two days back; the detail shows them as text', async () => {
          await openCollectionDetail(m.page, a, approvedPayment(accountApproval));
          await record.open();
          await record.fill({ amount: recorded, date: twoDaysBack, reference: markup, note: lineBreakNote });
          const answer = await record.press(recorded);
          requestId = answer.headers()['x-request-id'] ?? '';
          expect(answer.status(), 'the record is accepted').toBe(200);
          expect(answer.headers()['cache-control'] ?? '', 'the record answer is no-store').toMatch(/no-store/);
          const result = expectedRecord(accountApproval, m.user.username,
            { amount: recorded, refundedOn: twoDaysBack, reference: markup, note: lineBreakNote });
          await expect(record.evidence(recorded, refundDateLabel(twoDaysBack), m.user.username, markup)).toBeVisible();
          await expect(record.staff.main, 'the first line is kept as text').toContainText(injection.categoryName);
          await expect(record.staff.main).toContainText('Second line');
          titles.push(await m.page.title());
          stored.push(await storedText(m.page));
          await staffWatch.assertInert();
          return result;
        });

        await test.step('K and the guest read "Refunded": no reference, note, date input, staff name or markup on their pages', async () => {
          await openCustomerOrder(kPage.page, a, refundedCustomer(payable, done, accountApproval.reason));
          await expect(ui.chipRefunded(recorded)).toBeVisible();
          titles.push(await kPage.page.title());
          stored.push(await storedText(kPage.page));
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackWithRefund(gPage, gPlaced, refundedCustomer(g.amount, guestRecorded, guestApproval.reason));
          await expect(guestUi.chipRefunded(recorded)).toBeVisible();
          await reloadGuestOrder(gPage, gPlaced, refundedCustomer(g.amount, guestRecorded, guestApproval.reason));
          titles.push(await gPage.title());
          stored.push(await storedText(gPage));
          for (const text of [await ui.main.innerText(), await guestUi.main.innerText()]) {
            expect(holdsAny(text, [markup, guestMarkup, 'Second line', m.user.username]), 'no evidence on a customer page').toBe(false);
          }
          await customerWatch.assertInert();
          await guestWatch.assertInert();
        });

        const values = [a.trackingNumber, g.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine, rg.recipientName, rg.mobile,
          rg.addressLine, gPlaced.password, k.email, markup, guestMarkup, lineBreakNote, twoDaysBack, approved, recorded, payable,
        ].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line', async () => {
          await staffRecorded.settled();
          await customerRecorded.settled();
          await guestRecordedPage.settled();
          const urls = [...staffRecorded.urls, ...customerRecorded.urls, ...guestRecordedPage.urls].join('\n');
          expect(holdsAny(urls, values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny([...staffRecorded.console, ...customerRecorded.console, ...guestRecordedPage.console].join('\n'), values),
            'no value in the console').toBe(false);
        });

        await test.step('every Order answer is no-store; the API log holds the status line and none of the values', async () => {
          expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
          for (const answer of caching) {
            expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
          }
          let slice = '';
          await expect.poll(() => {
            slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the record status line', timeout: 10_000 }).toBe(true);
          expect(holdsAny(slice, values), 'the log holds no Order value, reference, note, date or log-secret amount').toBe(false);
        });
      } finally {
        await guest.close();
        await kPage.context.close();
        await m.context.close();
        day.assertSameDay();
      }
    });
});

test.describe('E2E-36-13 failed notice', () => {
  test('E2E-36-13 a refused "Refund sent" notice is listed as not delivered; the Refund, the figures and the customer view are unchanged',
    t6('@recovery', '@cross-26-36', '@cross-52-36'), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record notice');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: logSecretAmount('386.17') });
      const recorded = await recordedRefund(mSession, m.user.username, a, approval, {
        amount: logSecretAmount('271.35'), refundedOn: dhakaToday(), reference: syntheticRefundReference(), note: syntheticRefundNote(),
      });
      const kPage = await userContext(browser, k, null);
      const messages = messageUi(m.page);
      try {
        await test.step('the adapter refuses the "Refund sent" SMS: the delivery is Not delivered', async () => {
          const seeded = await seedDeliveryOutcome(a.trackingNumber, 'REFUND_COMPLETED', 'SMS', 'REJECTED');
          expect(seeded.state, 'the stand-in delivery failed').toBe('FAILED');
          expect(await failedListTrackingNumbers(mSession), 'the Order is on the failed list').toContain(a.trackingNumber);
        });

        await test.step('M\'s detail lists the "Refund sent" row as not delivered; the Refund and the figures are unchanged', async () => {
          await openCollectionDetail(m.page, a, recordedPayment(payable, recorded));
          await expect(messages.alert).toBeVisible();
          await messages.open();
          await expect(messages.rows.filter({ hasText: /^\s*Refund sent/ }).filter({ hasText: statusLabels.FAILED }).first()).toBeVisible();
          expect(recordedRows(a.trackingNumber).length, 'one Refund').toBe(1);
        });

        await test.step('K\'s view is unchanged: "Refunded", the Refunded row, Request a refund', async () => {
          await openCustomerOrder(kPage.page, a, refundedCustomer(payable, recorded, approval.reason));
          const ui = refundRequestUi(kPage.page);
          await expect(ui.chipRefunded('271.35')).toBeVisible();
          await ui.expectRefundedRow('271.35');
          await expect(ui.requestButton).toBeVisible();
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
        day.assertSameDay();
      }
    });
});
