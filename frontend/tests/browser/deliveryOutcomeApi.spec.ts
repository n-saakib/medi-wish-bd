import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import { apiCustomer, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  catalogFingerprint, deliveredOrder, dispatchedSnapshot, expectOutcomeResponse, failedOrder, outcomeApi, outcomeRoutes,
  outOrder, returnedOrder, statusNotes, syntheticNote,
} from './deliveryOutcomeSupport';
import {
  assignmentRows, deliveryItems, deliveryPerson, dispatchApi, userIdOf,
} from './dispatchSupport';
import { moneyFingerprint, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaffError, expectStaleAnswer, findInQueue, orderEventCounts, orderVersion,
  staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 41 T5 API specs (API-41-01…03): the delivery-outcome contract against the packaged jar and PostgreSQL. Chrome
 * only: the browser engine is irrelevant to an API answer. No Tracking Number, Order id, password, recipient, contact or
 * note is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the `delivered`,
 * `failed`, `retry` and `returned` routes answer 404 (or 403 through CSRF).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t41', '@t41-T5', ...extra] });

/** Tables a read or a refused command never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };

/** The body of an error answer without its `requestId`, so two refusals can be compared. */
async function bodyWithoutRequestId(response: APIResponse): Promise<Record<string, unknown>> {
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  delete body.requestId;
  return body;
}

test.describe('API-41-01 outcome shapes', () => {
  test('API-41-01 delivered, failed, retry, failed again and returned answer exact projections and reads change nothing',
    t5('@cross-40-41', '@cross-34-41'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome contract');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const p2 = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const firstNote = syntheticNote();
      const secondNote = syntheticNote();

      await test.step('D1 records P delivered: the item is DELIVERED at version +1 with no previous attempt', async () => {
        const money = moneyFingerprint(p.trackingNumber);
        const catalog = catalogFingerprint(p.trackingNumber);
        const snapshot = dispatchedSnapshot(p.trackingNumber);
        const item = await expectOutcomeResponse(await outcomeApi(d1.session).delivered(p.orderId, p.version), {
          id: p.orderId, status: 'DELIVERED', previousAttempt: null, version: p.version + 1, stored: storedOrderOf(p.trackingNumber),
        });
        expect(item.pickupAllowed, 'no pickup after delivery').toBe(false);
        expect(statusEvents(p.trackingNumber).map((event) => [event.toStatus, event.actor]), 'one Delivered row by D1')
          .toEqual([['CONFIRMED', mod.user.username], ['READY_FOR_DELIVERY', mod.user.username],
            ['OUT_FOR_DELIVERY', d1.user.username], ['DELIVERED', d1.user.username]]);
        expect(orderEventCounts(p.trackingNumber).ORDER_DELIVERED, 'one delivered notice').toBe(1);
        expectSame(moneyFingerprint(p.trackingNumber), money, 'the accepted money is unchanged');
        expectSame(catalogFingerprint(p.trackingNumber), catalog, 'the catalog is unchanged');
        expectSame(dispatchedSnapshot(p.trackingNumber), snapshot, 'the dispatched snapshot is unchanged');
      });

      await test.step('D1 records P2 failed with a note: the item is FAILED_DELIVERY carrying that attempt', async () => {
        const item = await expectOutcomeResponse(await outcomeApi(d1.session).failed(p2.orderId, p2.version, firstNote), {
          id: p2.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note: firstNote }, version: p2.version + 1,
        });
        expect(item.previousAttempt?.note, 'the answer holds the stripped note').toBe(firstNote);
        expect(statusNotes(p2.trackingNumber).map((row) => row.note), 'only the failed row holds a note')
          .toEqual([null, null, null, firstNote]);
        expect(orderEventCounts(p2.trackingNumber).ORDER_DELIVERY_FAILED, 'one failed notice').toBe(1);
      });

      await test.step('reads of the Failed Order change no table: the staff tab, the detail and D1\'s lists', async () => {
        const before = tableFingerprints(readOnlyExclusions);
        expect(await findInQueue(mod.session, p2.trackingNumber, 'FAILED_DELIVERY'), 'P2 is in the Failed delivery tab')
          .not.toBeNull();
        const detail = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p2.orderId),
          storedOrderOf(p2.trackingNumber), { id: p2.orderId, version: orderVersion(p2.trackingNumber) });
        expect(detail.history.at(-1), 'the last history entry is D1\'s failed attempt with the note')
          .toMatchObject({ status: 'FAILED_DELIVERY', actor: d1.user.username, note: firstNote });
        expect(detail.deliveryPerson, 'the assignee stays D1').toEqual({ username: d1.user.username, eligible: true });
        expect(await deliveryItems(d1.session, 'OUT_FOR_DELIVERY'), 'P2 left D1\'s lists').toEqual([]);
        expect(await deliveryItems(d1.session, 'READY_FOR_DELIVERY'), 'nothing to pick up').toEqual([]);
        expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
      });

      await test.step('M arranges a retry to D1: the detail is Out again; the same person writes no assignment row', async () => {
        const rows = assignmentRows(p2.trackingNumber).length;
        const answer = await outcomeApi(mod.session).retry(p2.orderId, orderVersion(p2.trackingNumber), d1.id);
        const detail = await expectStaffDetailResponse(answer, storedOrderOf(p2.trackingNumber),
          { id: p2.orderId, version: orderVersion(p2.trackingNumber) });
        expect(detail.status, 'Out for delivery again').toBe('OUT_FOR_DELIVERY');
        expect(detail.history.at(-1), 'the retry entry is M\'s, without a note')
          .toMatchObject({ status: 'OUT_FOR_DELIVERY', actor: mod.user.username, note: null });
        expect(assignmentRows(p2.trackingNumber), 'the same person: no new assignment row').toHaveLength(rows);
        expect(orderEventCounts(p2.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'a second out-for-delivery notice').toBe(2);
        const [listed] = await deliveryItems(d1.session, 'OUT_FOR_DELIVERY');
        expect(listed.id === p2.orderId && listed.previousAttempt?.note === firstNote, 'D1\'s list carries the previous attempt')
          .toBe(true);
      });

      await test.step('D1 fails P2 again: previousAttempt is the latest note; A records Returned', async () => {
        await expectOutcomeResponse(await outcomeApi(d1.session).failed(p2.orderId, orderVersion(p2.trackingNumber), secondNote),
          { id: p2.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note: secondNote }, version: orderVersion(p2.trackingNumber) });
        const money = moneyFingerprint(p2.trackingNumber);
        const catalog = catalogFingerprint(p2.trackingNumber);
        const snapshot = dispatchedSnapshot(p2.trackingNumber);
        const detail = await expectStaffDetailResponse(await outcomeApi(adm.session)
          .returned(p2.orderId, orderVersion(p2.trackingNumber)), storedOrderOf(p2.trackingNumber),
        { id: p2.orderId, version: orderVersion(p2.trackingNumber) });
        expect(detail.status, 'Returned').toBe('RETURNED');
        expect(detail.history.map((entry) => [entry.status, entry.actor, entry.note]), 'history with both notes')
          .toEqual([['PLACED', null, null], ['CONFIRMED', mod.user.username, null],
            ['READY_FOR_DELIVERY', mod.user.username, null], ['OUT_FOR_DELIVERY', d1.user.username, null],
            ['FAILED_DELIVERY', d1.user.username, firstNote], ['OUT_FOR_DELIVERY', mod.user.username, null],
            ['FAILED_DELIVERY', d1.user.username, secondNote], ['RETURNED', adm.user.username, null]]);
        expect(detail.payment, 'no payment state change').toEqual({ method: 'COD', state: 'NOT_COLLECTED' });
        expect(orderEventCounts(p2.trackingNumber).ORDER_RETURNED, 'one returned notice').toBe(1);
        expectSame(moneyFingerprint(p2.trackingNumber), money, 'the accepted money is unchanged');
        expectSame(catalogFingerprint(p2.trackingNumber), catalog, 'the catalog is unchanged');
        expectSame(dispatchedSnapshot(p2.trackingNumber), snapshot, 'the dispatched snapshot is unchanged');
      });
    });
});

test.describe('API-41-02 visibility without leaks', () => {
  test('API-41-02 another DeliveryPerson, staff, a Customer and anonymous cannot record an outcome on P',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome visibility');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const customer = await apiCustomer(api);
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const note = syntheticNote();
      expect((await d2.session.refresh()).status(), 'the other DeliveryPerson token is fresh').toBe(200);
      const before = tableFingerprints(readOnlyExclusions);

      await test.step('D2 gets the same 404 on P as on a random id, for delivered and failed', async () => {
        const other = outcomeApi(d2.session);
        const own = await other.delivered(p.orderId, p.version);
        const unknown = await other.delivered(randomUUID(), p.version);
        await expectStaffError(own, 404, 'NOT_FOUND');
        await expectStaffError(unknown, 404, 'NOT_FOUND');
        expect(await bodyWithoutRequestId(own), 'identical bodies apart from the request id')
          .toEqual(await bodyWithoutRequestId(unknown));
        await expectStaffError(await other.failed(p.orderId, p.version, note), 404, 'NOT_FOUND');
        await expectStaffError(await other.failed(randomUUID(), p.version, note), 404, 'NOT_FOUND');
        expect(await deliveryItems(d2.session, 'OUT_FOR_DELIVERY'), 'D2 lists nothing').toEqual([]);
      });

      await test.step('a non-assignee Moderator gets 404 on the delivery routes; a Customer 403; anonymous 401', async () => {
        await expectStaffError(await outcomeApi(mod.session).delivered(p.orderId, p.version), 404, 'NOT_FOUND');
        await expectStaffError(await outcomeApi(mod.session).failed(p.orderId, p.version, note), 404, 'NOT_FOUND');
        await expectStaffError(await outcomeApi(customer.session).delivered(p.orderId, p.version), 403, 'ACCESS_DENIED');
        await expectStaffError(await outcomeApi(customer.session).failed(p.orderId, p.version, note), 403, 'ACCESS_DENIED');
        await expectStaffError(await api.post(`${apiUrl}${outcomeRoutes.delivered(p.orderId)}`,
          { headers: json, data: JSON.stringify({ version: p.version }) }), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.post(`${apiUrl}${outcomeRoutes.failed(p.orderId)}`,
          { headers: json, data: JSON.stringify({ version: p.version, note }) }), 401, 'AUTHENTICATION_REQUIRED');
      });

      await test.step('D1 gets 403 on the staff routes retry, returned and failed', async () => {
        const own = outcomeApi(d1.session);
        await expectStaffError(await own.retry(p.orderId, p.version, d1.id), 403, 'ACCESS_DENIED');
        await expectStaffError(await own.returned(p.orderId, p.version), 403, 'ACCESS_DENIED');
        await expectStaffError(await own.staffFailed(p.orderId, p.version, note), 403, 'ACCESS_DENIED');
        await expectStaffError(await outcomeApi(customer.session).retry(p.orderId, p.version, d1.id), 403, 'ACCESS_DENIED');
        expect(tableFingerprints(readOnlyExclusions), 'no refusal changed a table').toEqual(before);
      });

      await test.step('positive control: D1 lists exactly P and records it delivered', async () => {
        expect((await deliveryItems(d1.session, 'OUT_FOR_DELIVERY')).map((item) => item.id), 'exactly P').toEqual([p.orderId]);
        await expectOutcomeResponse(await outcomeApi(d1.session).delivered(p.orderId, p.version),
          { id: p.orderId, status: 'DELIVERED' });
        expect(await deliveryItems(d1.session, 'OUT_FOR_DELIVERY'), 'P left the list').toEqual([]);
      });
    });
});

test.describe('API-41-03 refusal matrix on the packaged build', () => {
  test('API-41-03 a stale version, a wrong status, a terminal Order, bad notes and a wrong content type are refused',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome refusals');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const a = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const b = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const delivered = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const returned = await returnedOrder(mod.session, await plainOrder(api, k, products), d1);
      const failed = await failedOrder(mod.session, await plainOrder(api, k, products), d1);
      const own = outcomeApi(d1.session);
      const staff = outcomeApi(mod.session);
      const note = syntheticNote();
      expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      expect((await d1.session.refresh()).status(), 'the DeliveryPerson token is fresh').toBe(200);
      const money = moneyFingerprint(b.trackingNumber);
      const catalog = catalogFingerprint(b.trackingNumber);
      const before = tableFingerprints(readOnlyExclusions);
      const fiveOrders = [a, b, delivered, returned, failed];
      const noticesBefore = fiveOrders.map((order) => orderEventCounts(order.trackingNumber));

      await test.step('409 STALE_UPDATE, each at the current version with one cause', async () => {
        await expectStaleAnswer(await own.delivered(a.orderId, a.version - 1));
        await expectStaleAnswer(await own.failed(a.orderId, a.version - 1, note));
        await expectStaleAnswer(await staff.returned(b.orderId, b.version));
        await expectStaleAnswer(await staff.retry(b.orderId, b.version, d1.id));
        await expectStaleAnswer(await staff.staffFailed(b.orderId, b.version, note));
        await expectStaleAnswer(await own.failed(delivered.orderId, delivered.version, note));
        await expectStaleAnswer(await own.delivered(delivered.orderId, delivered.version));
        await expectStaleAnswer(await staff.retry(returned.orderId, returned.version, d1.id));
        await expectStaleAnswer(await staff.returned(returned.orderId, returned.version));
        await expectStaleAnswer(await staff.retry(failed.orderId, failed.version, userIdOf(mod.user.username)));
        await expectStaleAnswer(await staff.retry(failed.orderId, failed.version, randomUUID()));
        await expectStaleAnswer(await staff.retry(failed.orderId, failed.version - 1, d1.id));
        await expectStaleAnswer(await own.delivered(failed.orderId, failed.version));
        await expectStaffError(await dispatchApi(d1.session).pickup(failed.orderId, failed.version), 404, 'NOT_FOUND');
        expect(orderVersion(b.trackingNumber), 'the refusals kept the version').toBe(b.version);
      });

      await test.step('400 INVALID_REQUEST for bad bodies and 415 for another content type, at the current version', async () => {
        const delivery = (data: string) => own.raw('POST', outcomeRoutes.failed(b.orderId), data, json);
        for (const bad of [{ version: b.version, note: '' }, { version: b.version, note: '   ' },
          { version: b.version, note: 'x'.repeat(501) }, { version: b.version, note: 'bell\u0007' },
          { version: b.version, note: 'lone \ud800 surrogate' }, { version: b.version, note: 7 },
          { version: b.version }, { note }, { version: b.version, note, status: 'DELIVERED' }]) {
          await expectStaffError(await delivery(JSON.stringify(bad)), 400, 'INVALID_REQUEST');
        }
        await expectStaffError(await own.raw('POST', outcomeRoutes.delivered(b.orderId),
          JSON.stringify({ version: b.version, note }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await own.raw('POST', outcomeRoutes.delivered(b.orderId), '{', json), 400, 'INVALID_REQUEST');
        await expectStaffError(await staff.raw('POST', outcomeRoutes.returned(failed.orderId),
          JSON.stringify({ version: failed.version, note }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await staff.raw('POST', outcomeRoutes.retry(failed.orderId),
          JSON.stringify({ version: failed.version, deliveryPersonId: d1.id.toUpperCase() }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await staff.raw('POST', outcomeRoutes.staffFailed(b.orderId),
          JSON.stringify({ version: b.version, note: '' }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await own.raw('POST', outcomeRoutes.delivered(b.orderId), JSON.stringify({ version: b.version }),
          { 'Content-Type': 'text/plain' }), 415, 'INVALID_REQUEST', false);
      });

      await test.step('no refusal wrote anything: tables, money, catalog, snapshot, status rows and notices', async () => {
        expect(tableFingerprints(readOnlyExclusions), 'no table changed during the refusals').toEqual(before);
        expectSame(moneyFingerprint(b.trackingNumber), money, 'the accepted money is unchanged');
        expectSame(catalogFingerprint(b.trackingNumber), catalog, 'the catalog is unchanged');
        expect(statusEvents(b.trackingNumber).map((event) => event.toStatus), 'B has only its dispatch rows')
          .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
        expect(orderEventCounts(b.trackingNumber).ORDER_DELIVERED, 'no delivered notice for B').toBeUndefined();
        expect(fiveOrders.map((order) => orderEventCounts(order.trackingNumber)), 'no refusal wrote a notice (D14)')
          .toEqual(noticesBefore);
      });

      await test.step('positive control: one accepted delivered of B, then the replay is 409', async () => {
        await expectOutcomeResponse(await own.delivered(b.orderId, b.version), { id: b.orderId, status: 'DELIVERED' });
        await expectStaleAnswer(await own.delivered(b.orderId, b.version));
        expect(statusEvents(b.trackingNumber).filter((event) => event.toStatus === 'DELIVERED'), 'one Delivered row')
          .toHaveLength(1);
      });
    });
});
