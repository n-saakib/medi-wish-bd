import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import { apiCustomer, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  collectedExpectation, collectionApi, collectionRoutes, collectionRows, collectionTotal,
  deliveredAt, dispatchedAt, expectCollectionAnswer, minuteFloor, moneyDifference, moneySum, recordBody, shiftMinutes,
  syntheticCollectionNote, syntheticVoidReason, voidBody,
} from './codCollectionSupport';
import { deliveredOrder, outOrder } from './deliveryOutcomeSupport';
import { expectSame } from './orderHistorySupport';
import { deliveryPerson } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import {
  expectQueueResponse, expectStaffDetailResponse, expectStaffError, expectStaffJson, expectStaleAnswer, findInQueue,
  orderEventCounts, orderVersion, staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 42 T5 API specs (API-42-01…03): the cash-collection contract (implementation plan C1-C10) against the packaged
 * jar and PostgreSQL. Chrome only: the browser engine is irrelevant to an API answer. No Tracking Number, Order id,
 * password, amount, note or reason is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the detail's
 * `payment` has two keys, the `collection` routes answer 404 (or 403 through CSRF) and `collection=DUE` is a `400`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t42', '@t42-T5', ...extra] });

/** Tables a read or a refused command never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };

/** The body of an error answer without its `requestId`, so two refusals can be compared. */
async function bodyWithoutRequestId(response: APIResponse): Promise<Record<string, unknown>> {
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  delete body.requestId;
  return body;
}

test.describe('API-42-01 payment shapes', () => {
  test('API-42-01 the payment object is exact for Delivered and Out Orders, after record, void and re-record, and reads change nothing',
    t5('@cross-34-42', '@cross-41-42'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection contract');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const p = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const out = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const staff = staffOrdersApi(mod.session);
      const collect = collectionApi(mod.session);
      let payable = '';

      await test.step('reads: Delivered P and the Out Order both carry the widened object with nothing collected; only P is due', async () => {
        expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
        const before = tableFingerprints(readOnlyExclusions);
        const detail = await expectStaffDetailResponse(await staff.detail(p.orderId), storedOrderOf(p.trackingNumber),
          { id: p.orderId, version: orderVersion(p.trackingNumber) });
        payable = detail.summary.total;
        expect(detail.status, 'P is Delivered').toBe('DELIVERED');
        expect(detail.payment.collections, 'nothing recorded').toEqual([]);
        const outDetail = await expectStaffDetailResponse(await staff.detail(out.orderId), storedOrderOf(out.trackingNumber),
          { id: out.orderId, version: orderVersion(out.trackingNumber) });
        expect(outDetail.status, 'the control is Out for delivery').toBe('OUT_FOR_DELIVERY');
        expect(outDetail.payment.payable, 'payable is the Order total on every status').toBe(outDetail.summary.total);
        expect(await findInQueue(mod.session, p.trackingNumber, 'CASH_TO_RECORD'), 'Delivered and uncollected: due').not.toBeNull();
        expect(await findInQueue(mod.session, out.trackingNumber, 'CASH_TO_RECORD'), 'not Delivered: not due').toBeNull();
        expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
      });

      await test.step('record at the total with no note: COLLECTED, one entry by M, version +1, status and outbox unchanged', async () => {
        const events = statusEvents(p.trackingNumber);
        const notices = orderEventCounts(p.trackingNumber);
        const version = orderVersion(p.trackingNumber);
        const collectedAt = minuteFloor(deliveredAt(p.trackingNumber));
        const detail = await expectCollectionAnswer(await collect.record(p.orderId,
          recordBody({ version, amount: payable, collectedAt })), p,
        collectedExpectation(payable, payable, { actor: mod.user.username, note: null, collectedAt }));
        expect(detail.status, 'still Delivered').toBe('DELIVERED');
        expect(detail.version, 'the record bumped the version once').toBe(version + 1);
        expect(statusEvents(p.trackingNumber), 'no status row was written').toEqual(events);
        expect(orderEventCounts(p.trackingNumber), 'no notice was written').toEqual(notices);
        const rows = collectionRows(p.trackingNumber);
        expect(rows.length === 1 && rows[0].amount === payable && rows[0].actor === mod.user.username && !rows[0].voided
          && !rows[0].hasNote && rows[0].hasRequestId && rows[0].orderVersion === version + 1,
        'one active row by M at the total, without a note, recorded at the new version').toBe(true);
        expect(await findInQueue(mod.session, p.trackingNumber, 'CASH_TO_RECORD'), 'collected: no longer due').toBeNull();
      });

      await test.step('void with a reason: NOT_COLLECTED with the voided entry kept, version +1; P is due again', async () => {
        const version = orderVersion(p.trackingNumber);
        const reason = syntheticVoidReason();
        const detail = await expectCollectionAnswer(await collect.void(p.orderId, voidBody({ version, reason })), p,
          { entries: 1, voided: 1 });
        expect(detail.version, 'the void bumped the version once').toBe(version + 1);
        const [entry] = detail.payment.collections;
        expect(entry.amount === payable && entry.actor === mod.user.username && entry.voidedBy === mod.user.username
          && entry.voidReason === reason, 'the entry keeps its amount and records the voider and the reason').toBe(true);
        const [row] = collectionRows(p.trackingNumber);
        expect(row.voided && row.voidedBy === mod.user.username && row.hasVoidReason, 'the row is voided by M').toBe(true);
        expect(row.voidOrderVersion, 'voided at the new version').toBe(version + 1);
        expect(collectionTotal(p.trackingNumber).rows, 'no active row').toBe(0);
        expect(await findInQueue(mod.session, p.trackingNumber, 'CASH_TO_RECORD'), 'due again').not.toBeNull();
      });

      await test.step('A records again with an excess and a note: one active entry by A after the voided one, excess shown', async () => {
        const version = orderVersion(p.trackingNumber);
        const amount = moneySum(payable, '4.00');
        const note = syntheticCollectionNote();
        const detail = await expectCollectionAnswer(await collectionApi(adm.session).record(p.orderId,
          recordBody({ version, amount, collectedAt: minuteFloor(dispatchedAt(p.trackingNumber)), note })), p,
        collectedExpectation(payable, amount, { entries: 2, voided: 1, actor: adm.user.username, note }));
        expect(detail.payment.excess === '4.00', 'the excess over the total').toBe(true);
        expectSame(collectionRows(p.trackingNumber).map((row) => [row.actor, row.voided, row.hasNote]), [[mod.user.username, true, false], [adm.user.username, false, true]], 'oldest first: the voided row by M, then the active row by A');
        const total = collectionTotal(p.trackingNumber);
        expect(total.rows === 1 && total.sum === amount, 'only the active amount is counted').toBe(true);
      });

      await test.step('reads of the collected Order change no table; the answers are no-store with a request id', async () => {
        expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
        const before = tableFingerprints(readOnlyExclusions);
        const answer = await staff.detail(p.orderId);
        await expectStaffJson(answer);
        await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), {
          id: p.orderId, version: orderVersion(p.trackingNumber),
          payment: collectedExpectation(payable, moneySum(payable, '4.00'), { entries: 2, voided: 1, actor: adm.user.username }),
        });
        await expectQueueResponse(await collect.due(), { page: 0, status: 'CASH_TO_RECORD' });
        expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
      });
    });
});

test.describe('API-42-02 authority without leaks', () => {
  test('API-42-02 the assignee and a Customer get 403, anonymous 401, an unknown id the Ticket 34 404; an Admin records',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection authority');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const customer = await apiCustomer(api);
      const p = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const detail = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p.orderId),
        storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
      const payable = detail.summary.total;
      const body = recordBody({ version: p.version, amount: payable, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)) });
      const voiding = voidBody({ version: p.version, reason: syntheticVoidReason() });
      for (const actor of [d1, customer, mod, adm]) expect((await actor.session.refresh()).status(), 'a fresh token').toBe(200);
      const before = tableFingerprints(readOnlyExclusions);

      await test.step('D1 (the assignee) and a Customer get 403 on record, void and the due read', async () => {
        for (const session of [d1.session, customer.session]) {
          const own = collectionApi(session);
          await expectStaffError(await own.record(p.orderId, body), 403, 'ACCESS_DENIED');
          await expectStaffError(await own.void(p.orderId, voiding), 403, 'ACCESS_DENIED');
          await expectStaffError(await own.due(), 403, 'ACCESS_DENIED');
        }
      });

      await test.step('anonymous gets 401 on record, void and the due read', async () => {
        await expectStaffError(await api.post(`${apiUrl}${collectionRoutes.record(p.orderId)}`,
          { headers: json, data: JSON.stringify(body) }), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.post(`${apiUrl}${collectionRoutes.void(p.orderId)}`,
          { headers: json, data: JSON.stringify(voiding) }), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.get(`${apiUrl}/api/staff/orders?collection=DUE&page=0`), 401, 'AUTHENTICATION_REQUIRED');
      });

      await test.step('M on a random id gets the same 404 as Ticket 34\'s detail read and nothing is written', async () => {
        const unknown = randomUUID();
        const record = await collectionApi(mod.session).record(unknown, body);
        const voided = await collectionApi(mod.session).void(unknown, voiding);
        const read = await staffOrdersApi(mod.session).detail(unknown);
        await expectStaffError(record, 404, 'NOT_FOUND');
        await expectStaffError(voided, 404, 'NOT_FOUND');
        await expectStaffError(read, 404, 'NOT_FOUND');
        expect(await bodyWithoutRequestId(record), 'the record 404 equals the detail 404').toEqual(await bodyWithoutRequestId(read));
        expect(await bodyWithoutRequestId(voided), 'the void 404 equals the detail 404').toEqual(await bodyWithoutRequestId(read));
        expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(before);
        expect(collectionRows(p.trackingNumber).length, 'no row for P').toBe(0);
      });

      await test.step('positive control: an Admin reads the due list and records on P', async () => {
        const due = await expectQueueResponse(await collectionApi(adm.session).due(), { page: 0, status: 'CASH_TO_RECORD' });
        expect(due.totalItems >= 1, 'the Admin reads the due list').toBe(true);
        await expectCollectionAnswer(await collectionApi(adm.session).record(p.orderId, body), p,
          collectedExpectation(payable, payable, { actor: adm.user.username }));
        expectSame(collectionRows(p.trackingNumber).map((row) => row.actor), [adm.user.username], 'one row, by the Admin');
      });
    });
});

test.describe('API-42-03 refusal matrix on the packaged build', () => {
  test('API-42-03 a stale version, a wrong status, a second entry, bad bodies, bad times and a wrong content type are refused',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection refusals');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const a = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const b = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const out = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const own = collectionApi(mod.session);
      const payableOf = async (order: { orderId: string; trackingNumber: string }) => (await expectStaffDetailResponse(
        await staffOrdersApi(mod.session).detail(order.orderId), storedOrderOf(order.trackingNumber),
        { id: order.orderId, version: orderVersion(order.trackingNumber) })).summary.total;
      const payable = await payableOf(a);
      const payableB = await payableOf(b);
      const at = minuteFloor(deliveredAt(a.trackingNumber));
      const atB = minuteFloor(deliveredAt(b.trackingNumber));
      const good = (order: { version: number }, extra: Record<string, unknown> = {}) => ({
        version: order.version, amount: payable, collectedAt: at, note: null, ...extra,
      });
      /** B's own valid body: B's total at B's Delivered minute (A's minute may fall before B's pickup). */
      const goodB = (version: number, extra: Record<string, unknown> = {}) => ({
        version, amount: payableB, collectedAt: atB, note: null, ...extra,
      });
      const raw = (orderId: string, data: unknown, headers: Record<string, string> = json) =>
        own.raw('POST', collectionRoutes.record(orderId), typeof data === 'string' ? data : JSON.stringify(data), headers);
      expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      const before = tableFingerprints(readOnlyExclusions);
      const totals = collectionTotal();
      const versions = [a, b, out].map((order) => orderVersion(order.trackingNumber));

      await test.step('409 STALE_UPDATE: a stale version, an Order that is not Delivered, a void with nothing active', async () => {
        await expectStaleAnswer(await own.record(a.orderId, good({ version: a.version - 1 })));
        await expectStaleAnswer(await own.record(out.orderId, good(out, { collectedAt: minuteFloor(dispatchedAt(out.trackingNumber)) })));
        await expectStaleAnswer(await own.void(a.orderId, voidBody({ version: a.version, reason: syntheticVoidReason() })));
        await expectStaleAnswer(await own.void(a.orderId, voidBody({ version: a.version - 1, reason: syntheticVoidReason() })));
        expect(collectionRows(a.trackingNumber).length, 'no row was written for A').toBe(0);
        expect(collectionRows(out.trackingNumber).length, 'no row was written for the Out Order').toBe(0);
      });

      await test.step('400 INVALID_REQUEST at the current version: a three-key body, bad amounts, a missing note, bad times', async () => {
        const noNote = { version: a.version, amount: payable, collectedAt: at };
        const bad: [string, unknown][] = [
          ['three keys', noNote],
          ['an extra key', good(a, { status: 'DELIVERED' })],
          ['amount 0.00', good(a, { amount: '0.00' })],
          ['amount 0', good(a, { amount: '0' })],
          ['amount with three decimals', good(a, { amount: '1.234' })],
          ['amount with a leading zero', good(a, { amount: '0316' })],
          ['amount with a space', good(a, { amount: ' 316' })],
          ['amount in exponent form', good(a, { amount: '1e3' })],
          ['amount as a number', good(a, { amount: 316 })],
          ['a shortfall without a note', good(a, { amount: moneyDifference(payable, '1.00'), note: null })],
          ['an excess with a blank note', good(a, { amount: moneySum(payable, '1.00'), note: '   ' })],
          ['a time in the future', good(a, { collectedAt: shiftMinutes(Date.now(), 60) })],
          ['a time before the parcel left the store', good(a, { collectedAt: shiftMinutes(dispatchedAt(a.trackingNumber), -5) })],
          ['a time with an offset', good(a, { collectedAt: '2026-12-10T16:05:00+06:00' })],
          ['a time without a zone', good(a, { collectedAt: '2026-12-10T10:05:00' })],
          ['a note of 501 characters', good(a, { amount: moneySum(payable, '1.00'), note: 'x'.repeat(501) })],
        ];
        for (const [what, body] of bad) {
          await expectStaffError(await raw(a.orderId, body), 400, 'INVALID_REQUEST');
          expect(collectionRows(a.trackingNumber).length, `no row after ${what}`).toBe(0);
          expect(orderVersion(a.trackingNumber), `the version is unchanged after ${what}`).toBe(a.version);
        }
        await expectStaffError(await raw(a.orderId, '{'), 400, 'INVALID_REQUEST');
        await expectStaffError(await own.raw('POST', collectionRoutes.void(a.orderId), JSON.stringify({ version: a.version }), json),
          400, 'INVALID_REQUEST');
        await expectStaffError(await own.raw('POST', collectionRoutes.void(a.orderId),
          JSON.stringify({ version: a.version, reason: '   ' }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await own.raw('POST', collectionRoutes.void(a.orderId),
          JSON.stringify({ version: a.version, reason: 'x', note: null }), json), 400, 'INVALID_REQUEST');
      });

      await test.step('415 for text/plain on both routes', async () => {
        await expectStaffError(await raw(a.orderId, JSON.stringify(good(a)), { 'Content-Type': 'text/plain' }), 415,
          'INVALID_REQUEST', false);
        await expectStaffError(await own.raw('POST', collectionRoutes.void(a.orderId),
          JSON.stringify({ version: a.version, reason: 'x' }), { 'Content-Type': 'text/plain' }), 415, 'INVALID_REQUEST', false);
      });

      await test.step('no refusal wrote anything: tables, versions, status rows, notices and collections', async () => {
        expect(tableFingerprints(readOnlyExclusions), 'no table changed during the refusals').toEqual(before);
        expect([a, b, out].map((order) => orderVersion(order.trackingNumber)), 'the versions are unchanged').toEqual(versions);
        const after = collectionTotal();
        expect(after.rows === totals.rows && after.sum === totals.sum, 'no collection was counted').toBe(true);
      });

      await test.step('positive control: one accepted record of B, then a second entry at the current version is 409', async () => {
        await expectCollectionAnswer(await own.record(b.orderId, goodB(b.version)), b,
          collectedExpectation(payableB, payableB, { actor: mod.user.username, collectedAt: atB }));
        const rows = collectionRows(b.trackingNumber);
        const version = orderVersion(b.trackingNumber);
        await expectStaleAnswer(await own.record(b.orderId, goodB(version, { amount: moneySum(payableB, '1.00'), note: syntheticCollectionNote() })));
        expectSame(collectionRows(b.trackingNumber), rows, 'the second entry wrote nothing');
        expect(orderVersion(b.trackingNumber), 'and kept the version').toBe(version);
        expect(collectionTotal().rows, 'one more active collection overall').toBe(totals.rows + 1);
      });
    });
});
