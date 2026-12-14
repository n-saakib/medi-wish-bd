import { randomUUID } from 'node:crypto';
import { apiCustomer, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { csrfToken, secretForms } from './checkoutSupport';
import { collectionRows } from './codCollectionSupport';
import { deliveryPerson } from './dispatchSupport';
import { dateOffset, dhakaToday } from './discountSupport';
import { expectOpened, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder } from './manualReviewSupport';
import { expectSame, orderHistoryRoutes } from './orderHistorySupport';
import {
  dhakaDay, absentFromRefunds, absentFromRefundsToSend, accountSender, approvedCustomer, approvedPayment, approvedRefund,
  collectedMoney, collectionDhakaDate, expectAccountRefundAnswer, expectGuestRefundAnswer, findRefundToSend, guestSender,
  outboxRefundEvents, recordedEvidence, recordedPayment, recordedRefund, recordedRows, recordedTotal, refundApi,
  refundEventCounts, refundRecordBody, refundRoutes, refundRows, refundedCustomer, refundableOrder, seedRecordProducts,
  syntheticRefundNote, syntheticRefundReference,
} from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 36 T5 API specs (API-36-01…03): the refund record contract (implementation plan A2, A4, A5, A6, A7) against the
 * packaged jar and PostgreSQL. Chrome only: the browser engine is irrelevant to an API answer. No Tracking Number, Order
 * id, password, amount, reference or note is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-14. Before the feature each test fails at its first positive control: the record route
 * answers 404, `refund=APPROVED` is a `400` and the customer `payment` has no `refunded` key.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t36', '@t36-T5', ...extra] });

/** Tables a read or a refused command never writes, without the session tables and the notice tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };

/** What a refused request must never change: the collected money, the version, the request and Refund rows and the notices. */
function untouched(trackingNumber: string) {
  return {
    money: collectedMoney(trackingNumber), version: orderVersion(trackingNumber), rows: refundRows(trackingNumber),
    recorded: recordedRows(trackingNumber), events: orderEventCounts(trackingNumber), refundEvents: outboxRefundEvents(trackingNumber),
  };
}

test.describe('API-36-01 shapes', () => {
  test('API-36-01 the record and both payment shapes are exact through approval, record and a second cycle; reads change nothing',
    t5('@cross-30-36', '@cross-33-36', '@cross-34-36', '@cross-42-36'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(420_000);
      const day = dhakaDay();
      try {
        const admin = await actors('admin');
        const products = await seedRecordProducts(admin, 'Refund record contract');
        const k = await apiCustomer(api);
        const mod = await apiStaff(api, 'MODERATOR');
        const d1 = await deliveryPerson(api);
        const staff = staffOrdersApi(mod.session);
        const a = await refundableOrder(mod.session, await plainOrder(api, k.user, products), d1);
        const payable = a.amount;
        const today = day.today;
        const reference = syntheticRefundReference();
        const send = accountSender(k.session);
        const money = collectedMoney(a.trackingNumber);

        const approval = await test.step('K asks for the whole 1,040.00 and M approves 200.00: the Order is listed under Refunds to send, not Refunds', async () => {
          const first = await approvedRefund(mod.session, mod.user.username, send, a, a, { amount: '200.00' });
          const hit = await findRefundToSend(mod.session, a.trackingNumber);
          expect(hit, 'the approved Order is listed under Refunds to send').not.toBeNull();
          expect(await absentFromRefunds(mod.session, a.trackingNumber), 'decided: A is not under Refunds').toBe(true);
          return first;
        });

        await test.step('reads with an approval: K sees "approved", M sees the open approval; the reads change no table', async () => {
          const before = tableFingerprints(readOnlyExclusions);
          await expectAccountRefundAnswer(await k.session.call('GET', orderHistoryRoutes.detail(a.orderId)), a,
            approvedCustomer(payable, approval));
          await expectStaffDetailResponse(await staff.detail(a.orderId), storedOrderOf(a.trackingNumber), {
            id: a.orderId, version: orderVersion(a.trackingNumber), payment: approvedPayment(approval),
          });
          expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
          expect(recordedRows(a.trackingNumber), 'nothing is recorded yet').toEqual([]);
        });

        const recorded = await test.step('M records 200.00 dated today: the staff answer carries the evidence; one row, one notice, version + 1', async () => {
          const events = orderEventCounts(a.trackingNumber);
          const version = orderVersion(a.trackingNumber);
          const result = await recordedRefund(mod.session, mod.user.username, a, approval,
            { amount: '200.00', refundedOn: today, reference });
          const rows = recordedRows(a.trackingNumber);
          expect(rows.length === 1 && rows[0].amount === '200.00' && rows[0].refundedOn === today
            && rows[0].referenceLength === reference.length && rows[0].noteLength === null
            && rows[0].recordedBy === mod.user.username && rows[0].orderVersion === version + 1 && rows[0].hasRequestId,
          'one Refund of 200.00, dated today, with the evidence lengths and the version it was recorded at').toBe(true);
          expect(recordedEvidence(a.trackingNumber)[0].reference === reference, 'the stored reference is the typed one').toBe(true);
          expectSame(refundEventCounts(a.trackingNumber), { REFUND_APPROVED: 1, REFUND_COMPLETED: 1, REFUND_REQUESTED: 1 },
            'one notice per step');
          expectSame(orderEventCounts(a.trackingNumber), { ...events, REFUND_COMPLETED: 1 }, 'no other notice was written');
          expectSame(collectedMoney(a.trackingNumber), money, 'the collected money is unchanged (R1)');
          expect(storedOrderOf(a.trackingNumber).status, 'the Order is still Delivered').toBe('DELIVERED');
          return result;
        });

        await test.step('reads after the record: K sees "Refunded", the button is back; M sees COMPLETED; the tab no longer lists A', async () => {
          const before = tableFingerprints(readOnlyExclusions);
          await expectAccountRefundAnswer(await k.session.call('GET', orderHistoryRoutes.detail(a.orderId)), a,
            refundedCustomer(payable, recorded, approval.reason));
          await expectStaffDetailResponse(await staff.detail(a.orderId), storedOrderOf(a.trackingNumber), {
            id: a.orderId, version: orderVersion(a.trackingNumber), payment: recordedPayment(payable, recorded),
          });
          expect(await absentFromRefundsToSend(mod.session, a.trackingNumber), 'recorded: A leaves Refunds to send').toBe(true);
          expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
        });

        await test.step('second cycle: K asks again for 840.00, M approves 300.00, M records 250.00 with a note; 450.00 is refunded, 590.00 refundable', async () => {
          const second = await approvedRefund(mod.session, mod.user.username, send, a, a,
            { amount: '300.00', earlier: recorded.entries });
          expect(second.refunded, 'the first Refund counts while the second request is open').toBe('200.00');
          await expectAccountRefundAnswer(await k.session.call('GET', orderHistoryRoutes.detail(a.orderId)), a,
            approvedCustomer(payable, second));
          expect(await findRefundToSend(mod.session, a.trackingNumber), 'the second approval is listed again').not.toBeNull();
          const note = syntheticRefundNote();
          const shortRecord = await recordedRefund(mod.session, mod.user.username, a, second,
            { amount: '250.00', refundedOn: today, reference: syntheticRefundReference(), note });
          expect(shortRecord.refunded === '450.00' && shortRecord.refundable === '590.00', 'R is 450.00, refundable 590.00').toBe(true);
          expect(recordedRows(a.trackingNumber).map((row) => row.amount), 'two Refunds, oldest first').toEqual(['200.00', '250.00']);
          expect(recordedEvidence(a.trackingNumber)[1].note === note, 'the stored note is the typed one').toBe(true);
          expectSame(refundEventCounts(a.trackingNumber), {
            REFUND_APPROVED: 2, REFUND_COMPLETED: 2, REFUND_REQUESTED: 2,
          }, 'two cycles, two notices each');
          await expectAccountRefundAnswer(await k.session.call('GET', orderHistoryRoutes.detail(a.orderId)), a,
            refundedCustomer(payable, shortRecord, second.reason));
          expectSame(collectedMoney(a.trackingNumber), money, 'the collected money is unchanged (R1)');
        });
      } finally {
        day.assertSameDay();
      }
    });
});

test.describe('API-36-02 guest', () => {
  test('API-36-02 a guest Order is approved and recorded; the tracked view carries no evidence; the guest cookie on the record route is 401',
    t5('@cross-30-36', '@security'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record guest contract');
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const g = await guestReviewOrder(playwright, 'plain', products);
      const collected = await refundableOrder(mod.session, g, d1);
      const payable = collected.amount;
      const pair = { trackingNumber: g.trackingNumber, password: g.password };
      const forms = secretForms(g.password);
      const seen: string[] = [];
      const guest = await playwright.request.newContext({ baseURL: apiUrl });
      try {
        const approval = await test.step('G looks the Order up, asks for a refund of everything and M approves it', async () => {
          await expectOpened(await trackingApi(guest).lookup(pair));
          const approved = await approvedRefund(mod.session, mod.user.username, guestSender(guest), g, collected, { amount: payable });
          await expectGuestRefundAnswer(await trackingApi(guest).current(), g, approvedCustomer(payable, approved));
          expect(await findRefundToSend(mod.session, g.trackingNumber), 'the approved guest Order is listed').not.toBeNull();
          return approved;
        });
        const body = JSON.stringify(refundRecordBody({
          version: orderVersion(g.trackingNumber), amount: payable, refundedOn: dhakaToday(), reference: syntheticRefundReference(),
        }));

        await test.step('the guest cookie and CSRF token on the record route are 401: nothing is recorded', async () => {
          const before = untouched(g.trackingNumber);
          const total = recordedTotal();
          const tables = tableFingerprints(readOnlyExclusions);
          const answer = await guest.fetch(`${apiUrl}${refundRoutes.record(g.orderId)}`, {
            method: 'POST', data: body, headers: { ...json, 'X-XSRF-TOKEN': await csrfToken(guest) },
          });
          seen.push(await answer.text());
          await expectStaffError(answer, 401, 'AUTHENTICATION_REQUIRED');
          expectSame(untouched(g.trackingNumber), before, 'nothing was recorded');
          expect(recordedTotal(), 'no Refund was created anywhere').toBe(total);
          expect(tableFingerprints(readOnlyExclusions), 'the refusal changed no table').toEqual(tables);
        });

        await test.step('positive control: M records the whole approval; the tracked view says refunded, no button, no evidence', async () => {
          const recorded = await recordedRefund(mod.session, mod.user.username, collected, approval,
            { amount: payable, refundedOn: dhakaToday(), reference: syntheticRefundReference() });
          const current = await trackingApi(guest).current();
          seen.push(await current.text());
          await expectGuestRefundAnswer(current, g, refundedCustomer(payable, recorded, approval.reason));
          expect(recordedRows(g.trackingNumber).length, 'one Refund').toBe(1);
          expect(seen.length > 0 && seen.every((text) => text.length > 0), 'positive control: answers were captured').toBe(true);
          expect(forms.some((form) => seen.some((text) => text.includes(form))), 'no answer holds the password').toBe(false);
        });
      } finally {
        await guest.dispose();
        day.assertSameDay();
      }
    });
});

test.describe('API-36-03 refusal matrix', () => {
  test('API-36-03 a bad amount, date or body, a replay, a Customer, a DeliveryPerson, no token, an unknown Order and a wrong content type are refused',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(420_000);
      const day = dhakaDay();
      try {
        const admin = await actors('admin');
        const products = await seedRecordProducts(admin, 'Refund record refusals');
        const k = await apiCustomer(api);
        const mod = await apiStaff(api, 'MODERATOR');
        const d1 = await deliveryPerson(api);
        const a = await refundableOrder(mod.session, await plainOrder(api, k.user, products), d1);
        const payable = a.amount;
        const today = day.today;
        const reference = syntheticRefundReference();
        const approval = await approvedRefund(mod.session, mod.user.username, accountSender(k.session), a, a, { amount: '200.00' });
        const good = (extra: Record<string, unknown> = {}) => ({
          version: orderVersion(a.trackingNumber), amount: '200.00', refundedOn: today, reference, note: null, ...extra,
        });
        const send = (actor: { session: Parameters<typeof refundApi>[0] }, body: unknown, headers: Record<string, string> = json,
          token?: string | null) => refundApi(actor.session).raw('POST', refundRoutes.record(a.orderId),
          typeof body === 'string' ? body : JSON.stringify(body), headers, token);
        const without = (body: Record<string, unknown>, key: string) =>
          Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));

        await test.step('refusals before the record: 400 amount, date, evidence and keys, 415, 403, 401, 404; nothing is written', async () => {
          const before = untouched(a.trackingNumber);
          const total = recordedTotal();
          const tables = tableFingerprints(readOnlyExclusions);
          const collectedOn = collectionDhakaDate(a.trackingNumber);
          expect(collectionRows(a.trackingNumber).length, 'one collection').toBe(1);
          const bad: [string, unknown][] = [
            ['an amount above the approval', good({ amount: '200.01' })],
            ['a zero amount', good({ amount: '0.00' })],
            ['an amount in exponent form', good({ amount: '2e2' })],
            ['a short record without a note', good({ amount: '199.99' })],
            ['a date before the collection', good({ refundedOn: dateOffset(collectedOn, -1) })],
            ['a date after today', good({ refundedOn: dateOffset(today, 2) })],
            ['a date with a time', good({ refundedOn: `${today}T00:00` })],
            ['a blank reference', good({ reference: '   ' })],
            ['a reference of 101 characters', good({ reference: 'x'.repeat(101) })],
            ['a reference with a line break', good({ reference: 'Synthetic\nref' })],
            ['a note of 501 characters', good({ note: 'x'.repeat(501) })],
            ['no note key', without(good(), 'note')],
            ['an extra key', good({ state: 'COMPLETED' })],
            ['a JSON array', [reference]],
          ];
          for (const [what, body] of bad) {
            await expectStaffError(await send(mod, body), 400, 'INVALID_REQUEST');
            expect(recordedRows(a.trackingNumber).length, `no Refund after ${what}`).toBe(0);
          }
          await expectStaffError(await send(mod, '{'), 400, 'INVALID_REQUEST');
          await expectStaffError(await send(mod, JSON.stringify(good()), { 'Content-Type': 'text/plain' }), 415, 'INVALID_REQUEST', false);
          await expectStaffError(await send(k, good()), 403, 'ACCESS_DENIED');
          await expectStaffError(await send(d1, good()), 403, 'ACCESS_DENIED');
          await expectStaffError(await send(mod, good(), json, null), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await send(mod, good(), { ...json, Authorization: 'Bearer not-a-token' }, null), 401,
            'AUTHENTICATION_REQUIRED');
          await expectStaffError(await refundApi(mod.session).record(randomUUID(), good()), 404, 'NOT_FOUND');
          await expectStaffError(await refundApi(k.session).tab(), 403, 'ACCESS_DENIED');
          await expectStaffError(await refundApi(d1.session).toSend(), 403, 'ACCESS_DENIED');
          await expectStaffError(await api.get(`${apiUrl}/api/staff/orders${refundRoutes.tabToSendQuery()}`), 401, 'AUTHENTICATION_REQUIRED');
          expectSame(untouched(a.trackingNumber), before, 'no refusal changed the Order');
          expect(recordedTotal(), 'no refusal created a Refund').toBe(total);
          expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(tables);
        });

        await test.step('positive control: the same body with 200.00 is accepted; a stale version after it is 409', async () => {
          const stale = orderVersion(a.trackingNumber);
          const recorded = await recordedRefund(mod.session, mod.user.username, a, approval,
            { amount: '200.00', refundedOn: today, reference });
          expect(recordedRows(a.trackingNumber).length, 'one Refund').toBe(1);
          await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(a.orderId), storedOrderOf(a.trackingNumber), {
            id: a.orderId, version: orderVersion(a.trackingNumber), payment: recordedPayment(payable, recorded),
          });
          const after = untouched(a.trackingNumber);
          await expectStaffError(await send(mod, good({ version: stale })), 409, 'STALE_UPDATE');
          await expectStaffError(await send(mod, good()), 409, 'STALE_UPDATE');
          expectSame(untouched(a.trackingNumber), after, 'a replay changed nothing: one Refund, one notice');
          expect(await absentFromRefundsToSend(mod.session, a.trackingNumber), 'recorded: A is not under Refunds to send').toBe(true);
        });
      } finally {
        day.assertSameDay();
      }
    });
});
