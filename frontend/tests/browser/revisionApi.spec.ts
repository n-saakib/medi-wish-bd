import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import { ApiSession, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { cancelledOrder, guestSession } from './cancellationSupport';
import { outOrder } from './deliveryOutcomeSupport';
import { dispatchApi, deliveryPerson, expectDeliveryItem, readyOrder } from './dispatchSupport';
import { expectTrackedOrder, trackingApi } from './guestTrackingSupport';
import { moneyFingerprint } from './manualReviewSupport';
import { expectDetailResponse, expectSame, historyApi } from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  expectInvalidRevision, expectRevisionRefusal, guestRevisionOrder, revisedOrder, revisionApi, revisionRoutes,
  revisionRows, seedRevisionProducts, storedRevisionNumber, syntheticAgreementNote, threePackOrder,
} from './revisionSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 39 T5 API specs (API-39-01…03): the revision contract against the packaged jar and PostgreSQL. Chrome only: the
 * browser engine is irrelevant to an API answer. No Tracking Number, Order id, password, recipient or note is written
 * to a title or message. Line numbers are `order_lines.line_number`: `pack` is line 1 and `plain` line 2 of the fixture
 * Orders `threePack` (3 and 1) and `twoPackOnePlain` (2 and 1).
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the revise route
 * answers 404 (or 403 through CSRF) and the staff detail has no `revision`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t39', '@t39-T5', ...extra] });

/** Tables a read never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };
const validBody = (version: number) => JSON.stringify({ version, changes: [{ line: 1, quantity: 1 }], note: syntheticAgreementNote() });

async function bodyWithoutRequestId(response: APIResponse): Promise<Record<string, unknown>> {
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  delete body.requestId;
  return body;
}

/** A private read answer: `Cache-Control: no-store` and an `X-Request-ID` (plan API-39-01). */
function expectNoStoreCorrelated(response: APIResponse, what: string): void {
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', `${what}: Cache-Control`).toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', `${what}: X-Request-ID`).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
}

test.describe('API-39-01 revision shapes', () => {
  test('API-39-01 the revision answer, staff, customer, guest and delivery views carry exact shapes; reads change nothing',
    t5('@cross-33-39', '@cross-30-39', '@cross-34-39', '@cross-42-39'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise contract');
      const k = await registerThroughApi(api);
      const kAuth = ProfileApi.forUser(api, k);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await threePackOrder(api, k, products);
      const g = await guestRevisionOrder(playwright, 'twoPackOnePlain', products);
      await readyOrder(mod.session, g, d1);
      const guest = await guestSession(playwright, g);
      try {
        await test.step('before: the staff detail of a never-revised Order has revision 1 and no revisions', async () => {
          const detail = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p.orderId),
            storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
          expect([detail.revision, detail.revisions.length], 'revision 1 and no revision entries').toEqual([1, 0]);
        });

        await test.step('M revises P (pack 3 to 2) and G (plain removed): each answer is a staff detail with the oracle totals', async () => {
          const revised = await revisedOrder(mod.session, p, { 1: 2 });
          expect(revised.revisions, 'one revision').toBe(1);
          await revisedOrder(mod.session, g, { 2: 0 });
        });

        await test.step('reads: the staff detail, K\'s detail, the guest view and D1\'s card; nothing written', async () => {
          const before = tableFingerprints(readOnlyExclusions);
          const staff = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p.orderId),
            storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          expect(staff.payment.payable, 'payment.payable is the revised payable').toBe(staff.summary.total);
          expect(staff.summary.total, 'the payable is below the original').not.toBe(staff.summary.originalTotal);
          await expectDetailResponse(await historyApi(kAuth).detail(p.orderId), storedOrderOf(p.trackingNumber),
            { id: p.orderId, placedAt: p.placedAt, cancellation: 'SELF_SERVICE', quantities: [2, 1] });
          const tracked = await trackingApi(guest).current();
          expect(tracked.status(), 'the guest view').toBe(200);
          expectNoStoreCorrelated(tracked, 'the guest view');
          expectTrackedOrder(await tracked.json(), storedOrderOf(g.trackingNumber),
            { placedAt: g.placedAt, cancellation: 'SUPPORT', quantities: [2, 0] });
          const list = await dispatchApi(d1.session).deliveryOrders('READY_FOR_DELIVERY');
          expect(list.status(), 'D1\'s list').toBe(200);
          expectNoStoreCorrelated(list, 'D1\'s list');
          const item = ((await list.json()) as { items: { trackingNumber: string }[] }).items
            .find((entry) => entry.trackingNumber === g.trackingNumber);
          expect(item, 'G is on D1\'s Ready list').toBeDefined();
          expectDeliveryItem(item, { stored: storedOrderOf(g.trackingNumber), id: g.orderId, status: 'READY_FOR_DELIVERY',
            revised: { quantities: [2, 0] } });
          expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
        });

        await test.step('SQL: one revision record each, the revision numbers move to 2', async () => {
          expect(revisionRows(p.trackingNumber)).toHaveLength(1);
          expect(revisionRows(g.trackingNumber)).toHaveLength(1);
          expect(storedRevisionNumber(p.trackingNumber)).toBe(2);
        });
      } finally {
        await guest.dispose();
      }
    });
});

test.describe('API-39-02 denied paths', () => {
  test('API-39-02 a random id, wrong roles and anonymous callers are refused with valid JSON bodies; nothing is written',
    t5('@security'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise denied');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await threePackOrder(api, k, products);
      const anonymous = await playwright.request.newContext();
      try {
        await test.step('M on a random id and on "not-a-uuid": identical 404 bodies; nothing written', async () => {
          const version = orderVersion(p.trackingNumber);
          const random = await revisionApi(mod.session).raw(revisionRoutes.revise(randomUUID()), validBody(version));
          const malformed = await revisionApi(mod.session).raw(revisionRoutes.revise('not-a-uuid'), validBody(version));
          await expectStaffError(random, 404, 'NOT_FOUND');
          await expectStaffError(malformed, 404, 'NOT_FOUND');
          expect(await bodyWithoutRequestId(random), 'identical 404 bodies').toEqual(await bodyWithoutRequestId(malformed));
          expect(revisionRows(p.trackingNumber), 'nothing written').toEqual([]);
        });

        await test.step('a Customer and a DeliveryPerson: 403 with the order\'s own version; the version is unchanged', async () => {
          const version = orderVersion(p.trackingNumber);
          const customer = await ApiSession.signIn(k);
          try {
            await expectStaffError(await revisionApi(customer).raw(revisionRoutes.revise(p.orderId), validBody(version)),
              403, 'ACCESS_DENIED');
          } finally {
            await customer.dispose();
          }
          await expectStaffError(await revisionApi(d1.session).raw(revisionRoutes.revise(p.orderId), validBody(version)),
            403, 'ACCESS_DENIED');
          expect(orderVersion(p.trackingNumber), 'the version is unchanged').toBe(version);
          expect(revisionRows(p.trackingNumber), 'nothing written').toEqual([]);
        });

        await test.step('an anonymous caller (JSON body, no Bearer): 401', async () => {
          const answer = await anonymous.post(`${apiUrl}${revisionRoutes.revise(p.orderId)}`,
            { data: validBody(orderVersion(p.trackingNumber)), headers: json });
          await expectStaffError(answer, 401, 'AUTHENTICATION_REQUIRED', false);
          expect(revisionRows(p.trackingNumber), 'nothing written').toEqual([]);
        });

        await test.step('positive control: M revises P', async () => {
          await revisedOrder(mod.session, p, { 1: 2 });
        });
      } finally {
        await anonymous.dispose();
      }
    });
});

test.describe('API-39-03 refusal matrix', () => {
  test('API-39-03 single-cause 409s share one body; 400 and 415 rows; money and revisions unchanged; one accepted reduction',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise refusals');
      const k = await registerThroughApi(api);
      const kAuth = ProfileApi.forUser(api, k);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const stale = await threePackOrder(api, k, products);
      const out = await outOrder(mod.session, await threePackOrder(api, k, products), d1);
      const cancelled = await cancelledOrder(kAuth, await threePackOrder(api, k, products));
      const placed = await threePackOrder(api, k, products);
      const watched = [stale, out, cancelled, placed];
      const staleVersion = orderVersion(stale.trackingNumber);
      await revisedOrder(mod.session, stale, { 2: 0 });
      const money = Object.fromEntries(watched.map((order) => [order.trackingNumber, moneyFingerprint(order.trackingNumber)]));
      const versions = Object.fromEntries(watched.map((order) => [order.trackingNumber, orderVersion(order.trackingNumber)]));
      const events = Object.fromEntries(watched.map((order) => [order.trackingNumber, statusEvents(order.trackingNumber)]));
      const records = Object.fromEntries(watched.map((order) => [order.trackingNumber, revisionRows(order.trackingNumber)]));
      const reduction = [{ line: 1, quantity: 2 }];
      const note = syntheticAgreementNote();
      const send = (order: { orderId: string }, body: Record<string, unknown>) =>
        revisionApi(mod.session).raw(revisionRoutes.revise(order.orderId), JSON.stringify(body));
      const current = () => orderVersion(placed.trackingNumber);

      await test.step('a stale version, an Out Order and a Cancelled Order: 409 with one body except requestId', async () => {
        const onStale = await expectRevisionRefusal(await revisionApi(mod.session).revise(stale, staleVersion, reduction, note));
        const onOut = await expectRevisionRefusal(await revisionApi(mod.session).revise(out, orderVersion(out.trackingNumber),
          reduction, note));
        const onCancelled = await expectRevisionRefusal(await revisionApi(mod.session).revise(cancelled,
          orderVersion(cancelled.trackingNumber), reduction, note));
        expect(onStale, 'the stale-version body equals the Out body').toEqual(onOut);
        expect(onStale, 'the stale-version body equals the Cancelled body').toEqual(onCancelled);
      });

      await test.step('an increase, an addition, a replacement, a price key, a unit key, a blank note, every line to 0: 400', async () => {
        const version = current();
        const base = { version, note };
        const rows: Record<string, unknown>[] = [
          { ...base, changes: [{ line: 1, quantity: 4 }] },
          { ...base, changes: [{ line: 1, quantity: 2, productId: products.flagged.id }] },
          { ...base, changes: [{ line: 1, quantity: 0 }, { productId: products.flagged.id }] },
          { ...base, changes: [{ line: 1, quantity: 2, unitPrice: '1.00' }] },
          { ...base, changes: [{ line: 1, quantity: 2, saleUnit: 'Box of 100' }] },
          { version, note: '   ', changes: reduction },
          { ...base, changes: [{ line: 1, quantity: 0 }, { line: 2, quantity: 0 }] },
        ];
        for (const body of rows) await expectInvalidRevision(await send(placed, body));
        expect(current(), 'the version is unchanged').toBe(version);
      });

      await test.step('a non-JSON type: 415', async () => {
        await expectStaffError(await revisionApi(mod.session).raw(revisionRoutes.revise(placed.orderId),
          JSON.stringify({ version: current(), changes: reduction, note }), 'text/plain'), 415, 'INVALID_REQUEST', false);
      });

      await test.step('nothing written by any refusal; the accepted snapshot and money are unchanged', async () => {
        for (const order of watched) {
          const revisions = order === stale ? 1 : 0;
          expect(revisionRows(order.trackingNumber), 'no new revision record').toHaveLength(revisions);
          expect(orderVersion(order.trackingNumber), 'the version is unchanged').toBe(versions[order.trackingNumber]);
          expectSame(statusEvents(order.trackingNumber), events[order.trackingNumber], 'no status row was written');
          expectSame(moneyFingerprint(order.trackingNumber), money[order.trackingNumber], 'the money is unchanged');
          expect(revisionRows(order.trackingNumber)).toEqual(records[order.trackingNumber]);
        }
      });

      await test.step('paired positive control: one accepted reduction; the money fingerprint is still unchanged', async () => {
        await revisedOrder(mod.session, placed, { 1: 2 }, { note });
        expectSame(moneyFingerprint(placed.trackingNumber), money[placed.trackingNumber], 'a revision never touches the accepted snapshot');
      });
    });
});
