import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { APIResponse } from '@playwright/test';
import { apiCustomer, apiStaff, type ApiActor } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { secretForms } from './checkoutSupport';
import {
  collectedExpectation, collectionApi, deliveredAt, expectCollectionAnswer, minuteFloor, recordBody, syntheticCollectionNote,
  syntheticVoidReason, voidBody,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson } from './dispatchSupport';
import { expectOpened, expectSameRefusal, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { expectSame, orderHistoryRoutes } from './orderHistorySupport';
import {
  absentFromRefunds, accountSender, afterRecord, collectedMoney, expectAccountRefundAnswer,
  expectGuestRefundAnswer, findRefund, guestRefundApi, moneyDifference, moneySum, outboxRefundEvents, pendingCustomer,
  pendingExcess, refundApi, refundCheck, refundEventCounts, refundRoutes, refundRowTotal, refundRows, refundableOrder,
  reviewBody, submitBody, syntheticDecisionReason, syntheticRefundReason, type CustomerPaymentExpectation,
} from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { apiLogPath, apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 35 T5 API specs (API-35-01…03): the refund contract (implementation plan A1-A8) against the packaged jar and
 * PostgreSQL. Chrome only: the browser engine is irrelevant to an API answer. No Tracking Number, Order id, password,
 * amount or reason is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the account detail
 * and the staff detail carry no refund keys, the routes answer 404 (or 403 through CSRF) and `refund=PENDING` is a `400`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t35', '@t35-T5', ...extra] });

/** Tables a read or a refused command never writes, without the session tables and the notice tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };

/** The staff `payment` of an Order collected at `payable` with the refund keys `refund` describes. */
const collectedPayment = (payable: string, refund: Parameters<typeof refundCheck>[0]) =>
  ({ state: 'COLLECTED' as const, collected: payable, entries: 1, refund: refundCheck(refund) });

/** The body of an error answer without its `requestId`, so two refusals can be compared. */
async function bodyWithoutRequestId(response: APIResponse): Promise<Record<string, unknown>> {
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  expect(typeof body.requestId, 'a correlation id').toBe('string');
  delete body.requestId;
  return body;
}

/** `body` without `key`, for a body one key short of an accepted one. */
function without(body: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));
}

/** What a refused request must never change: the collected money, the version, the refund rows and the notices. */
function untouched(trackingNumber: string) {
  return {
    money: collectedMoney(trackingNumber), version: orderVersion(trackingNumber), rows: refundRows(trackingNumber),
    events: orderEventCounts(trackingNumber), refundEvents: outboxRefundEvents(trackingNumber),
  };
}

/** The account detail read of `order` by `actor`, checked against `expected`. */
async function readAccount(actor: ApiActor, order: FixtureOrder, expected: CustomerPaymentExpectation) {
  return expectAccountRefundAnswer(await actor.session.call('GET', orderHistoryRoutes.detail(order.orderId)), order, expected);
}

test.describe('API-35-01 shapes', () => {
  test('API-35-01 the customer and staff payment shapes are exact through request, repeat, approval and an excess; reads change nothing',
    t5('@cross-33-35', '@cross-34-35', '@cross-42-35'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund contract');
      const k = await apiCustomer(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const staff = staffOrdersApi(mod.session);
      const a = await refundableOrder(mod.session, await plainOrder(api, k.user, products), d1);
      const payable = a.amount;
      const partial = moneyDifference(payable, '10.00');
      const reason = syntheticRefundReason();
      const staffReason = syntheticDecisionReason();
      const e = await deliveredOrder(mod.session, await plainOrder(api, k.user, products), d1);
      const payableE = storedOrderOf(e.trackingNumber).originalTotal;
      const withExcess = moneySum(payableE, '4.00');
      let requestedAt = '';

      await test.step('reads before any request: K may ask, M sees nothing pending, the tab does not list A; the reads change no table', async () => {
        const before = tableFingerprints(readOnlyExclusions);
        await readAccount(k, a, { paid: payable, canRequestRefund: true });
        await expectStaffDetailResponse(await staff.detail(a.orderId), storedOrderOf(a.trackingNumber), {
          id: a.orderId, version: orderVersion(a.trackingNumber), payment: collectedPayment(payable, afterRecord(payable, payable)),
        });
        expect(await absentFromRefunds(mod.session, a.trackingNumber), 'nothing is pending: A is not under Refunds').toBe(true);
        expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
      });

      const afterAsk = { money: collectedMoney(a.trackingNumber), version: 0 };
      await test.step('K submits: one pending request for the whole collected cash, version +1, one notice; the answer is the account detail', async () => {
        const version = orderVersion(a.trackingNumber);
        const events = orderEventCounts(a.trackingNumber);
        const money = collectedMoney(a.trackingNumber);
        const answer = await refundApi(k.session).submit(a.orderId, submitBody({ reason }));
        const payment = await expectAccountRefundAnswer(answer, a, {
          paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
        });
        requestedAt = payment.refund!.requestedAt;
        expect(orderVersion(a.trackingNumber), 'the request bumped the version once').toBe(version + 1);
        const rows = refundRows(a.trackingNumber);
        expect(rows.length === 1 && rows[0].state === 'PENDING_REVIEW' && rows[0].source === 'CUSTOMER'
          && rows[0].requestedAmount === payable && rows[0].approvedAmount === null && rows[0].customerReasonLength === reason.length
          && rows[0].decidedBy === null, 'one pending customer request for the whole collected cash').toBe(true);
        expectSame(refundEventCounts(a.trackingNumber), { REFUND_REQUESTED: 1 }, 'one request notice');
        expectSame(orderEventCounts(a.trackingNumber), { ...events, REFUND_REQUESTED: 1 }, 'no other notice was written');
        expectSame(collectedMoney(a.trackingNumber), money, 'the collected money is unchanged (R1)');
        afterAsk.money = collectedMoney(a.trackingNumber);
        afterAsk.version = orderVersion(a.trackingNumber);
      });

      await test.step('K repeats: 200 with the same request, no second row, no second notice, no version bump', async () => {
        const answer = await refundApi(k.session).submit(a.orderId, submitBody({ reason: syntheticRefundReason() }));
        const payment = await expectAccountRefundAnswer(answer, a, {
          paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason, requestedAt },
        });
        expect(payment.refund!.requestedAt === requestedAt, 'the same request, not a new one').toBe(true);
        expect(refundRows(a.trackingNumber).length, 'still one row').toBe(1);
        expectSame(refundEventCounts(a.trackingNumber), { REFUND_REQUESTED: 1 }, 'still one request notice');
        expect(orderVersion(a.trackingNumber), 'the repeat bumped nothing').toBe(afterAsk.version);
      });

      await test.step('reads with a pending request: K sees "requested"; M lists A under Refunds and sees one pending entry; reads change no table', async () => {
        const before = tableFingerprints(readOnlyExclusions);
        await readAccount(k, a, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason, requestedAt } });
        const hit = await findRefund(mod.session, a.trackingNumber);
        expect(hit, 'A is listed under Refunds').not.toBeNull();
        await expectStaffDetailResponse(await staff.detail(a.orderId), storedOrderOf(a.trackingNumber), {
          id: a.orderId, version: orderVersion(a.trackingNumber),
          payment: collectedPayment(payable, {
            openRefund: payable, refundable: '0.00', ownOrder: false, refunds: [pendingCustomer(payable, reason)],
          }),
        });
        expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
      });

      await test.step('M approves P - 10.00: the staff detail shows the approved entry, the rest closes; collected money is unchanged', async () => {
        const version = orderVersion(a.trackingNumber);
        const answer = await refundApi(mod.session).review(a.orderId,
          reviewBody({ version, outcome: 'APPROVE', amount: partial, reason: staffReason }));
        await expectStaffDetailResponse(answer, storedOrderOf(a.trackingNumber), {
          id: a.orderId, version: orderVersion(a.trackingNumber),
          payment: collectedPayment(payable, {
            openRefund: partial, refundable: '10.00', ownOrder: false,
            refunds: [{
              source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, customerReason: reason, approvedAmount: partial,
              decisionReason: staffReason, decidedBy: mod.user.username,
            }],
          }),
        });
        expect(orderVersion(a.trackingNumber), 'the decision bumped the version once').toBe(version + 1);
        expectSame(collectedMoney(a.trackingNumber), afterAsk.money, 'the collected money is unchanged (R1)');
        expectSame(refundEventCounts(a.trackingNumber), { REFUND_APPROVED: 1, REFUND_REQUESTED: 1 }, 'one request and one approval notice');
        expect(await absentFromRefunds(mod.session, a.trackingNumber), 'decided: A leaves the Refunds tab').toBe(true);
      });

      await test.step('K reads again: approved for the partial amount, "paid" still the collected cash, no staff data', async () => {
        const before = tableFingerprints(readOnlyExclusions);
        await readAccount(k, a, {
          paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: partial, reason, requestedAt },
        });
        expect(tableFingerprints(readOnlyExclusions), 'the read changed no table').toEqual(before);
      });

      await test.step('M records P + 4.00 on E: the tab lists E and its first entry is a pending COLLECTION_EXCESS request', async () => {
        const version = orderVersion(e.trackingNumber);
        const note = syntheticCollectionNote();
        const answer = await collectionApi(mod.session).record(e.orderId, recordBody({
          version, amount: withExcess, collectedAt: minuteFloor(deliveredAt(e.trackingNumber)), note,
        }));
        await expectCollectionAnswer(answer, e, collectedExpectation(payableE, withExcess, {
          actor: mod.user.username, note,
          refund: refundCheck({
            openRefund: '4.00', refundable: payableE, minApproval: '0.01', refunds: [pendingExcess('4.00')],
          }),
        }));
        expect(orderVersion(e.trackingNumber), 'the record bumped the version once, excess request included').toBe(version + 1);
        expect(await findRefund(mod.session, e.trackingNumber), 'E is listed under Refunds').not.toBeNull();
        const rows = refundRows(e.trackingNumber);
        expect(rows.length === 1 && rows[0].source === 'COLLECTION_EXCESS' && rows[0].state === 'PENDING_REVIEW'
          && rows[0].requestedAmount === '4.00' && rows[0].customerReasonLength === null, 'one pending excess request of 4.00').toBe(true);
        expectSame(refundEventCounts(e.trackingNumber), {}, 'an excess request writes no refund notice');
        await readAccount(k, e, { paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: null } });
        await expectStaffDetailResponse(await staff.detail(e.orderId), storedOrderOf(e.trackingNumber), {
          id: e.orderId, version: orderVersion(e.trackingNumber),
          payment: collectedExpectation(payableE, withExcess, {
            actor: mod.user.username, note,
            refund: refundCheck({
              openRefund: '4.00', refundable: payableE, minApproval: '0.01', refunds: [pendingExcess('4.00')],
            }),
          }),
        });
      });

      await test.step('nothing moved collected money: A\'s collection and status are as after the request', async () => {
        expectSame(collectedMoney(a.trackingNumber), afterAsk.money, 'A\'s collected money is unchanged');
        expect(storedOrderOf(a.trackingNumber).status, 'A is still Delivered').toBe('DELIVERED');
      });
    });
});

test.describe('API-35-02 guest', () => {
  test('API-35-02 a guest asks through the tracking cookie and CSRF; no cookie is 401, no CSRF is 403; no password reaches an answer or the log',
    t5('@cross-30-35', '@security'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund guest contract');
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const g = await guestReviewOrder(playwright, 'plain', products);
      const collected = await refundableOrder(mod.session, g, d1);
      const payable = collected.amount;
      const reason = syntheticRefundReason();
      const pair = { trackingNumber: g.trackingNumber, password: g.password };
      const forms = secretForms(g.password);
      const seen: string[] = [];
      const contexts = [await playwright.request.newContext({ baseURL: apiUrl }), await playwright.request.newContext({ baseURL: apiUrl })];
      const [signedOut, guest] = contexts;
      try {
        await test.step('context 2 looks up G (CSRF pair): its current Order carries payment with the button on and no request', async () => {
          await expectOpened(await trackingApi(guest).lookup(pair));
          await expectGuestRefundAnswer(await trackingApi(guest).current(), g, { paid: payable, canRequestRefund: true });
        });

        const before = {
          rows: refundRows(g.trackingNumber), total: refundRowTotal(), tables: tableFingerprints(readOnlyExclusions),
          state: untouched(g.trackingNumber),
        };
        await test.step('refusals: context 1 (CSRF pair, no cookie) is 401, context 2 without the CSRF header is 403; nothing is created', async () => {
          const noCookie = await guestRefundApi(signedOut).submit(submitBody({ reason }));
          const noCsrf = await guestRefundApi(guest).submit(submitBody({ reason }), { csrf: false });
          seen.push(await noCookie.text(), await noCsrf.text());
          await expectSameRefusal([noCookie], { status: 401, code: 'AUTHENTICATION_REQUIRED' }, forms);
          await expectSameRefusal([noCsrf], { status: 403, code: 'ACCESS_DENIED' }, forms);
          expect(refundRows(g.trackingNumber), 'no row was written').toEqual(before.rows);
          expect(refundRowTotal(), 'no refund request exists anywhere new').toBe(before.total);
          expectSame(untouched(g.trackingNumber), before.state, 'the Order is untouched');
          expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(before.tables);
        });

        let requestId = '';
        await test.step('positive control: context 2 submits with the CSRF header: 200 tracked Order with the request and no id', async () => {
          const version = orderVersion(g.trackingNumber);
          const answer = await guestRefundApi(guest).submit(submitBody({ reason }));
          requestId = answer.headers()['x-request-id'] ?? '';
          seen.push(await answer.text());
          const payment = await expectGuestRefundAnswer(answer, g, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
          });
          expect(payment.refund!.state, 'the request is open').toBe('REQUESTED');
          expect(orderVersion(g.trackingNumber), 'the request bumped the version once').toBe(version + 1);
          const rows = refundRows(g.trackingNumber);
          expect(rows.length === 1 && rows[0].state === 'PENDING_REVIEW' && rows[0].source === 'CUSTOMER'
            && rows[0].requestedAmount === payable, 'one pending customer request').toBe(true);
          expectSame(refundEventCounts(g.trackingNumber), { REFUND_REQUESTED: 1 }, 'one request notice');
        });

        await test.step('the tracked current Order shows the request; the collection and status are unchanged; M lists the Order', async () => {
          const current = await trackingApi(guest).current();
          seen.push(await current.text());
          await expectGuestRefundAnswer(current, g, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
          expectSame(collectedMoney(g.trackingNumber), before.state.money, 'the collected money is unchanged (R1)');
          expect(await findRefund(mod.session, g.trackingNumber), 'M lists the guest Order under Refunds').not.toBeNull();
        });

        await test.step('no answer body and no API log line holds a form of the guest password', async () => {
          expect(seen.length > 0 && seen.every((text) => text.length > 0), 'positive control: answers were captured').toBe(true);
          expect(forms.some((form) => seen.some((text) => text.includes(form))), 'no answer holds the password').toBe(false);
          let slice = '';
          await expect.poll(() => {
            slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the submit status line', timeout: 10_000 }).toBe(true);
          expect(forms.some((form) => slice.includes(form)), 'the log holds no form of the password').toBe(false);
        });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    });
});

test.describe('API-35-03 refusal matrix', () => {
  test('API-35-03 an uncollected Order, other owners, bad bodies, bounds, stale versions, wrong roles, self-review and void are refused',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(480_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund refusals');
      const k = await apiCustomer(api);
      const l = await apiCustomer(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const s = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const u = await deliveredOrder(mod.session, await plainOrder(api, k.user, products), d1);
      const a = await refundableOrder(mod.session, await plainOrder(api, k.user, products), d1);
      const b = await refundableOrder(mod.session, await plainOrder(api, k.user, products), d1);
      const own = await refundableOrder(mod.session, await plainOrder(api, s.user, products), d1);
      const payable = a.amount;
      const reason = syntheticRefundReason();
      const raw = (actor: { session: Parameters<typeof refundApi>[0] }, method: 'GET' | 'POST', path: string, data?: unknown,
        headers: Record<string, string> = json, token?: string | null) =>
        refundApi(actor.session).raw(method, path, typeof data === 'string' || data === undefined ? data : JSON.stringify(data),
          headers, token);
      const submitRaw = (actor: { session: Parameters<typeof refundApi>[0] }, order: FixtureOrder, data: unknown,
        headers: Record<string, string> = json) => raw(actor, 'POST', refundRoutes.submit(order.orderId), data, headers);
      const reviewRaw = (actor: { session: Parameters<typeof refundApi>[0] }, order: FixtureOrder, data: unknown,
        headers: Record<string, string> = json) => raw(actor, 'POST', refundRoutes.review(order.orderId), data, headers);
      const approve = (order: FixtureOrder, extra: Record<string, unknown> = {}) => ({
        version: orderVersion(order.trackingNumber), outcome: 'APPROVE', amount: '10.00', reason: syntheticDecisionReason(), ...extra,
      });
      const rejectBody = (order: FixtureOrder, extra: Record<string, unknown> = {}) => ({
        version: orderVersion(order.trackingNumber), outcome: 'REJECT', reason: syntheticDecisionReason(), ...extra,
      });
      const orders = [u, a, b, own];

      await test.step('refusals before any request: uncollected 409, bad submit bodies 400, 415, other owner and unknown 404, no pending 409', async () => {
        const before = orders.map((order) => untouched(order.trackingNumber));
        const rows = refundRowTotal();
        const tables = tableFingerprints(readOnlyExclusions);
        await readAccount(k, u, { paid: null, canRequestRefund: false });
        await expectStaffError(await submitRaw(k, u, submitBody({ reason })), 409, 'STALE_UPDATE');
        const bad: [string, unknown][] = [
          ['an empty object', {}],
          ['an extra key amount', { reason, amount: payable }],
          ['an extra key version', { reason, version: orderVersion(a.trackingNumber) }],
          ['a number as the reason', { reason: 5 }],
          ['a null reason', { reason: null }],
          ['a blank reason', { reason: '   ' }],
          ['a reason of 501 characters', { reason: 'x'.repeat(501) }],
          ['a reason with a control character', { reason: 'Synthetic: bad\u0000reason' }],
          ['a JSON array', [reason]],
        ];
        for (const [what, body] of bad) {
          await expectStaffError(await submitRaw(k, a, body), 400, 'INVALID_REQUEST');
          expect(refundRows(a.trackingNumber).length, `no row after ${what}`).toBe(0);
        }
        await expectStaffError(await submitRaw(k, a, '{'), 400, 'INVALID_REQUEST');
        await expectStaffError(await submitRaw(k, a, JSON.stringify(submitBody({ reason })), { 'Content-Type': 'text/plain' }), 415,
          'INVALID_REQUEST', false);
        const foreign = await submitRaw(l, a, submitBody({ reason }));
        const unknown = await submitRaw(l, { ...a, orderId: randomUUID() }, submitBody({ reason }));
        await expectStaffError(foreign, 404, 'NOT_FOUND');
        await expectStaffError(unknown, 404, 'NOT_FOUND');
        expectSame(await bodyWithoutRequestId(foreign), await bodyWithoutRequestId(unknown), 'someone else\'s Order answers the unknown-id 404');
        await expectStaffError(await reviewRaw(mod, { ...a, orderId: randomUUID() }, approve(a)), 404, 'NOT_FOUND');
        await expectStaffError(await reviewRaw(mod, b, rejectBody(b)), 409, 'STALE_UPDATE');
        expect(orders.map((order) => untouched(order.trackingNumber)), 'no refusal changed an Order').toEqual(before);
        expect(refundRowTotal(), 'no refusal created a request').toBe(rows);
        expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(tables);
      });

      await test.step('positive controls: K asks on A and S asks on the Order S placed; each answer is the account detail', async () => {
        await accountSender(k.session)(a, reason, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
        const ownPaid = own.amount;
        const ownReason = syntheticRefundReason();
        await accountSender(s.session)(own, ownReason, {
          paid: ownPaid, canRequestRefund: false, refund: { state: 'REQUESTED', reason: ownReason },
        });
        expect(refundRows(a.trackingNumber).length === 1 && refundRows(own.trackingNumber).length === 1, 'one request each').toBe(true);
      });

      await test.step('wrong roles and anonymous: K and D1 are 403 on review and tab; anonymous is 401; nothing is decided', async () => {
        const before = untouched(a.trackingNumber);
        const tables = tableFingerprints(readOnlyExclusions);
        const body = approve(a);
        for (const actor of [k, d1]) {
          await expectStaffError(await reviewRaw(actor, a, body), 403, 'ACCESS_DENIED');
          await expectStaffError(await refundApi(actor.session).tab(), 403, 'ACCESS_DENIED');
        }
        await expectStaffError(await api.post(`${apiUrl}${refundRoutes.review(a.orderId)}`,
          { headers: json, data: JSON.stringify(body) }), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.post(`${apiUrl}${refundRoutes.submit(a.orderId)}`,
          { headers: json, data: JSON.stringify(submitBody({ reason })) }), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.get(`${apiUrl}/api/staff/orders${refundRoutes.tabQuery()}`), 401, 'AUTHENTICATION_REQUIRED');
        expectSame(untouched(a.trackingNumber), before, 'nothing was decided');
        expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(tables);
        expect(await findRefund(mod.session, a.trackingNumber), 'positive control: M reads the tab and lists A').not.toBeNull();
      });

      await test.step('bad review bodies at the current version are 400: three keys, an extra key, bad amounts, outcome and reasons', async () => {
        const before = untouched(a.trackingNumber);
        const tables = tableFingerprints(readOnlyExclusions);
        const version = orderVersion(a.trackingNumber);
        const bad: [string, unknown][] = [
          ['three keys (no reason)', without(approve(a), 'reason')],
          ['no version', without(approve(a), 'version')],
          ['an extra key', approve(a, { note: null })],
          ['approve amount 0.00', approve(a, { amount: '0.00' })],
          ['approve amount 0', approve(a, { amount: '0' })],
          ['approve amount cap + 0.01', approve(a, { amount: moneySum(payable, '0.01') })],
          ['approve amount with three decimals', approve(a, { amount: '1.234' })],
          ['approve amount with a leading zero', approve(a, { amount: '010.00' })],
          ['approve amount with a space', approve(a, { amount: ' 10.00' })],
          ['approve amount in exponent form', approve(a, { amount: '1e1' })],
          ['approve amount as a number', approve(a, { amount: 10 })],
          ['approve without an amount', without(approve(a), 'amount')],
          ['an unknown outcome', rejectBody(a, { outcome: 'MAYBE' })],
          ['an amount on reject', rejectBody(a, { amount: '10.00' })],
          ['reject without a reason', without(rejectBody(a), 'reason')],
          ['reject with a blank reason', rejectBody(a, { reason: '   ' })],
          ['approve with a blank reason', approve(a, { reason: '   ' })],
          ['a reason of 501 characters', approve(a, { reason: 'x'.repeat(501) })],
        ];
        for (const [what, body] of bad) {
          await expectStaffError(await reviewRaw(mod, a, body), 400, 'INVALID_REQUEST');
          expect(orderVersion(a.trackingNumber), `the version is unchanged after ${what}`).toBe(version);
        }
        await expectStaffError(await reviewRaw(mod, a, '{'), 400, 'INVALID_REQUEST');
        await expectStaffError(await reviewRaw(mod, a, JSON.stringify(approve(a)), { 'Content-Type': 'text/plain' }), 415,
          'INVALID_REQUEST', false);
        expectSame(untouched(a.trackingNumber), before, 'no bad body decided or changed anything');
        expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(tables);
      });

      await test.step('a stale version is 409 on a valid approve and a valid reject; nothing is decided', async () => {
        const before = untouched(a.trackingNumber);
        const stale = orderVersion(a.trackingNumber) - 1;
        await expectStaffError(await reviewRaw(mod, a, approve(a, { version: stale })), 409, 'STALE_UPDATE');
        await expectStaffError(await reviewRaw(mod, a, rejectBody(a, { version: stale })), 409, 'STALE_UPDATE');
        expectSame(untouched(a.trackingNumber), before, 'a stale review changed nothing');
      });

      await test.step('self-review: S on the Order S placed gets the wrong-role 403 body; M then approves it', async () => {
        const before = untouched(own.trackingNumber);
        const fromS = await reviewRaw(s, own, approve(own));
        const fromD1 = await reviewRaw(d1, own, approve(own));
        await expectStaffError(fromS, 403, 'ACCESS_DENIED');
        await expectStaffError(fromD1, 403, 'ACCESS_DENIED');
        expectSame(await bodyWithoutRequestId(fromS), await bodyWithoutRequestId(fromD1), 'S\'s body equals D1\'s apart from requestId');
        await expectStaffError(await reviewRaw(s, own, rejectBody(own)), 403, 'ACCESS_DENIED');
        await expectStaffError(await reviewRaw(s, own, approve(own, { version: orderVersion(own.trackingNumber) - 1 })), 403,
          'ACCESS_DENIED');
        expectSame(untouched(own.trackingNumber), before, 'nothing was decided');
        const approved = await reviewRaw(mod, own, approve(own));
        await expectStaffDetailResponse(approved, storedOrderOf(own.trackingNumber), {
          id: own.orderId, version: orderVersion(own.trackingNumber),
          payment: collectedPayment(own.amount, {
            openRefund: '10.00', refundable: moneyDifference(own.amount, '10.00'), ownOrder: false,
            refunds: [{ source: 'CUSTOMER', state: 'APPROVED', requestedAmount: own.amount, approvedAmount: '10.00', decidedBy: mod.user.username }],
          }),
        });
        expect(refundRows(own.trackingNumber).map((row) => [row.state, row.decidedBy]), 'one approval, by M')
          .toEqual([['APPROVED', mod.user.username]]);
      });

      await test.step('the boundary: 0.01 is accepted (positive control); a second approval has no pending request and is 409', async () => {
        const version = orderVersion(a.trackingNumber);
        const answer = await refundApi(mod.session).review(a.orderId,
          reviewBody({ version, outcome: 'APPROVE', amount: '0.01', reason: syntheticDecisionReason() }));
        await expectStaffDetailResponse(answer, storedOrderOf(a.trackingNumber), {
          id: a.orderId, version: orderVersion(a.trackingNumber),
          payment: collectedPayment(payable, {
            openRefund: '0.01', refundable: moneyDifference(payable, '0.01'), ownOrder: false,
            refunds: [{
              source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, customerReason: reason, approvedAmount: '0.01',
              decidedBy: mod.user.username,
            }],
          }),
        });
        expect(orderVersion(a.trackingNumber), 'the approval bumped the version once').toBe(version + 1);
        const before = untouched(a.trackingNumber);
        await expectStaffError(await reviewRaw(mod, a, rejectBody(a)), 409, 'STALE_UPDATE');
        await expectStaffError(await reviewRaw(mod, a, approve(a)), 409, 'STALE_UPDATE');
        expectSame(untouched(a.trackingNumber), before, 'no pending request: nothing changed');
      });

      await test.step('after an approval a void at the fresh version is 400, at the stale version 409; the collection stays', async () => {
        const before = untouched(a.trackingNumber);
        const tables = tableFingerprints(readOnlyExclusions);
        const version = orderVersion(a.trackingNumber);
        await expectStaffError(await collectionApi(mod.session).void(a.orderId,
          voidBody({ version, reason: syntheticVoidReason() })), 400, 'INVALID_REQUEST');
        await expectStaffError(await collectionApi(mod.session).void(a.orderId,
          voidBody({ version: version - 1, reason: syntheticVoidReason() })), 409, 'STALE_UPDATE');
        expectSame(untouched(a.trackingNumber), before, 'the void changed nothing');
        expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(tables);
        expect(await absentFromRefunds(mod.session, a.trackingNumber), 'positive control: the tab read still works and A is decided').toBe(true);
      });
    });
});
