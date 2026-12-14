import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import { ApiSession, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { guestSession } from './cancellationSupport';
import {
  cancelRequestRows, cancellationRequestApi, cancellationRequestRoutes, expectFixtureShape, noteBody, notedOrder,
  r1Fingerprint, requestBody, requestedOrder, requestKeysIn, requestNoteMaxLength, syntheticCoordinationNote,
  syntheticRequestNote,
} from './cancellationRequestSupport';
import { deliveredOrder, expectOutcomeResponse, outOrder, outcomeApi } from './deliveryOutcomeSupport';
import { deliveryPerson, dispatchApi, expectDeliveryItem, readyOrder } from './dispatchSupport';
import { expectTrackedOrder, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectDetailResponse, historyApi } from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, queueHit, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { tableFingerprints } from './testApi';

/**
 * Ticket 43 T5 API specs (API-43-01…03): the cancellation-request contract against the packaged jar and PostgreSQL.
 * Chrome only: the browser engine is irrelevant to an API answer. No Tracking Number, Order id, password, recipient or
 * note is written to a title or message. Every refusal is paired in its test with an accepted command or read, each
 * `400` and `409` row has exactly one cause, and the R1 fingerprint (`r1Fingerprint`) plus the request rows are compared
 * before and after.
 *
 * Written test-first on 2026-12-14. Before the feature each test fails at its first positive control: the request route
 * answers 404 and the staff detail has no `cancellationRequest`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t43', '@t43-T5', ...extra] });

/** Tables a read never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];

async function bodyWithoutRequestId(response: APIResponse): Promise<Record<string, unknown>> {
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  delete body.requestId;
  return body;
}

/** A private answer: `Cache-Control: no-store` and an `X-Request-ID` (plan API-43-01). */
function expectNoStoreCorrelated(response: APIResponse, what: string): void {
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', `${what}: Cache-Control`).toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', `${what}: X-Request-ID`).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
}

/** What a refused command must leave alone: the version, the request rows and the R1 fingerprint of each Order. */
function untouched(trackingNumbers: string[]) {
  const before = Object.fromEntries(trackingNumbers.map((trackingNumber) => [trackingNumber, {
    version: orderVersion(trackingNumber), rows: cancelRequestRows(trackingNumber), r1: r1Fingerprint(trackingNumber),
  }]));
  return (): void => {
    for (const trackingNumber of trackingNumbers) {
      expect(orderVersion(trackingNumber), 'the version is unchanged').toBe(before[trackingNumber].version);
      expect(cancelRequestRows(trackingNumber), 'no request or note row changed').toEqual(before[trackingNumber].rows);
      expect(r1Fingerprint(trackingNumber), 'the R1 fingerprint is unchanged').toEqual(before[trackingNumber].r1);
    }
  };
}

test.describe('API-43-01 request shapes', () => {
  test('API-43-01 the request, note, staff, queue, customer, guest and delivery views carry exact shapes; reads change nothing',
    t5('@cross-33-43', '@cross-30-43', '@cross-34-43', '@cross-40-43'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request contract');
      const k = await registerThroughApi(api);
      const kAuth = ProfileApi.forUser(api, k);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const open = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const failing = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const returning = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const plain = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const placedG = await guestReviewOrder(playwright, 'plain', products);
      const g = await outOrder(mod.session, placedG, d1);
      const guest = await guestSession(playwright, placedG);
      const requestNote = syntheticRequestNote();
      const coordination = syntheticCoordinationNote();
      try {
        await test.step('before: the staff detail of an Out Order has a null cancellationRequest and no queue chip', async () => {
          await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(open.orderId),
            storedOrderOf(open.trackingNumber), { id: open.orderId, version: orderVersion(open.trackingNumber) });
          expect((await queueHit(mod.session, open.trackingNumber, 'ALL')).item.cancellationRequested,
            'no request, no queue flag').toBe(false);
        });

        await test.step('M records a request: the answer is a staff detail at version + 1 with the open request shape', async () => {
          const before = orderVersion(open.trackingNumber);
          const answer = await cancellationRequestApi(mod.session).request(open, before, 'CUSTOMER_REQUEST', requestNote);
          expectNoStoreCorrelated(answer, 'the request answer');
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(open.trackingNumber), {
            id: open.orderId, version: before + 1,
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] },
          });
          expect(detail.status, 'the request does not move the status').toBe('OUT_FOR_DELIVERY');
          expectFixtureShape(detail, 'staffDetailOpen');
        });

        await test.step('M adds a coordination note: the answer lists it, again in the open request shape', async () => {
          const before = orderVersion(open.trackingNumber);
          const answer = await cancellationRequestApi(mod.session).note(open, before, coordination);
          expectNoStoreCorrelated(answer, 'the note answer');
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(open.trackingNumber), {
            id: open.orderId, version: before + 1,
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
          });
          expectFixtureShape(detail, 'staffDetailOpen');
        });

        await test.step('the builder records the other requests (store-caused on the guest Order) as positive controls', async () => {
          await requestedOrder(mod.session, failing, 'STORE_CAUSED');
          await requestedOrder(mod.session, returning, 'CUSTOMER_REQUEST');
          await requestedOrder(mod.session, g, 'STORE_CAUSED');
        });

        await test.step('reads: staff detail and queue, the customer detail, the guest view and D1\'s list; nothing written', async () => {
          const before = tableFingerprints(readOnlyExclusions);
          const staff = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(open.orderId),
            storedOrderOf(open.trackingNumber), {
              id: open.orderId, version: orderVersion(open.trackingNumber),
              cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
            });
          expectFixtureShape(staff, 'staffDetailOpen');

          const flagged = await queueHit(mod.session, open.trackingNumber, 'ALL');
          expect(flagged.item.cancellationRequested, 'the queue item of the requested Order is flagged').toBe(true);
          expectFixtureShape(flagged.item, 'queueItemOpen');
          const plainHit = await queueHit(mod.session, plain.trackingNumber, 'ALL');
          expect(plainHit.item.cancellationRequested, 'an Order without a request is not flagged').toBe(false);
          expectFixtureShape(plainHit.item, 'queueItemClosed');

          const mine = await historyApi(kAuth).detail(open.orderId);
          expectNoStoreCorrelated(mine, 'the customer detail');
          const customer = await expectDetailResponse(mine, storedOrderOf(open.trackingNumber),
            { id: open.orderId, placedAt: open.placedAt, cancellation: 'REQUESTED' });
          expectFixtureShape(customer, 'customerDetailRequested');
          expect(requestKeysIn(await mine.text()), 'no request key in the customer answer').toEqual([]);

          const tracked = await trackingApi(guest).current();
          expect(tracked.status(), 'the guest view').toBe(200);
          expectNoStoreCorrelated(tracked, 'the guest view');
          expectTrackedOrder(await tracked.json(), storedOrderOf(g.trackingNumber),
            { placedAt: g.placedAt, cancellation: 'REQUESTED' });
          expect(requestKeysIn(await tracked.text()), 'no request key in the guest answer').toEqual([]);

          const list = await dispatchApi(d1.session).deliveryOrders('OUT_FOR_DELIVERY');
          expect(list.status(), 'D1\'s list').toBe(200);
          expectNoStoreCorrelated(list, 'D1\'s list');
          expect(requestKeysIn(await list.text()), 'no request key in D1\'s list').toEqual([]);
          const items = ((await list.json()) as { items: { trackingNumber: string }[] }).items;
          const requested = items.find((entry) => entry.trackingNumber === open.trackingNumber);
          const ordinary = items.find((entry) => entry.trackingNumber === plain.trackingNumber);
          expect(requested, 'the requested Order is on D1\'s list').toBeDefined();
          expect(ordinary, 'the ordinary Order is on D1\'s list').toBeDefined();
          expectDeliveryItem(requested, { stored: storedOrderOf(open.trackingNumber), id: open.orderId,
            status: 'OUT_FOR_DELIVERY', cancellationRequested: true });
          expectFixtureShape(requested, 'deliveryItemRequested');
          expectDeliveryItem(ordinary, { stored: storedOrderOf(plain.trackingNumber), id: plain.orderId,
            status: 'OUT_FOR_DELIVERY', cancellationRequested: false });
          expectFixtureShape(ordinary, 'deliveryItemPlain');
          expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
        });

        await test.step('D1 records Delivered on the requested Order and failed on another: the answers keep their shape', async () => {
          const delivered = await expectOutcomeResponse(
            await outcomeApi(d1.session).delivered(open.orderId, orderVersion(open.trackingNumber)),
            { id: open.orderId, status: 'DELIVERED', version: orderVersion(open.trackingNumber), cancellationRequested: false });
          expectFixtureShape(delivered, 'deliveredAnswer');
          const failed = await expectOutcomeResponse(
            await outcomeApi(d1.session).failed(failing.orderId, orderVersion(failing.trackingNumber),
              syntheticCoordinationNote()),
            { id: failing.orderId, status: 'FAILED_DELIVERY', version: orderVersion(failing.trackingNumber),
              cancellationRequested: false });
          expectFixtureShape(failed, 'failedAnswer');
        });

        await test.step('the staff detail after Delivered and after Returned carries the closed outcome shapes', async () => {
          const afterDelivered = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(open.orderId),
            storedOrderOf(open.trackingNumber), {
              id: open.orderId, version: orderVersion(open.trackingNumber),
              cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
            });
          expect(afterDelivered.status, 'Delivered').toBe('DELIVERED');
          expect(afterDelivered.cancellationRequest?.outcome, 'the outcome is Delivered').toBe('DELIVERED');
          expectFixtureShape(afterDelivered, 'staffDetailDelivered');

          const returned = await expectStaffDetailResponse(
            await outcomeApi(mod.session).returned(returning.orderId, orderVersion(returning.trackingNumber)),
            storedOrderOf(returning.trackingNumber), {
              id: returning.orderId, version: orderVersion(returning.trackingNumber),
              cancellationRequest: { reason: 'CUSTOMER_REQUEST' },
            });
          expect(returned.status, 'Returned').toBe('RETURNED');
          expect(returned.cancellationRequest?.outcome, 'the outcome is Returned').toBe('RETURNED');
          expectFixtureShape(returned, 'staffDetailReturned');
        });

        await test.step('SQL: one request row and one note row on the first Order, one request row on the others', async () => {
          const rows = cancelRequestRows(open.trackingNumber);
          expect(rows.request?.reason, 'the stored reason').toBe('CUSTOMER_REQUEST');
          expect(rows.notes.map((row) => row.note), 'the stored coordination note').toEqual([coordination]);
          for (const order of [failing, returning, g]) {
            const stored = cancelRequestRows(order.trackingNumber);
            expect(stored.request !== null && stored.notes.length === 0, 'one request row and no note row').toBe(true);
          }
          expect(cancelRequestRows(plain.trackingNumber).request, 'no row for an Order without a request').toBeNull();
        });
      } finally {
        await guest.dispose();
      }
    });
});

test.describe('API-43-02 denied paths', () => {
  test('API-43-02 a DeliveryPerson, a Customer and unknown ids are refused with valid JSON bodies; nothing is written',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request denied');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const q = await requestedOrder(mod.session, await outOrder(mod.session, await plainOrder(api, k, products), d1));
      const check = untouched([p.trackingNumber, q.trackingNumber]);
      const requestJson = (version: number) => JSON.stringify(requestBody(version, 'CUSTOMER_REQUEST', syntheticRequestNote()));
      const noteJson = (version: number) => JSON.stringify(noteBody(version, syntheticCoordinationNote()));
      const routes = [
        { name: 'request', path: (id: string) => cancellationRequestRoutes.request(id), body: requestJson },
        { name: 'note', path: (id: string) => cancellationRequestRoutes.note(id), body: noteJson },
      ];

      await test.step('M on a random id and on "not-a-uuid": identical 404 bodies on both routes', async () => {
        for (const route of routes) {
          const version = orderVersion(p.trackingNumber);
          const api43 = cancellationRequestApi(mod.session);
          const random = await api43.raw(route.path(randomUUID()), route.body(version));
          const malformed = await api43.raw(route.path('not-a-uuid'), route.body(version));
          await expectStaffError(random, 404, 'NOT_FOUND');
          await expectStaffError(malformed, 404, 'NOT_FOUND');
          expect(await bodyWithoutRequestId(random), `identical 404 bodies on the ${route.name} route`)
            .toEqual(await bodyWithoutRequestId(malformed));
        }
      });

      await test.step('a DeliveryPerson, the assignee included, and a Customer: 403 on both routes', async () => {
        const customer = await ApiSession.signIn(k);
        try {
          for (const route of routes) {
            const version = orderVersion(p.trackingNumber);
            await expectStaffError(await cancellationRequestApi(d1.session).raw(route.path(p.orderId), route.body(version)),
              403, 'ACCESS_DENIED');
            await expectStaffError(await cancellationRequestApi(customer).raw(route.path(p.orderId), route.body(version)),
              403, 'ACCESS_DENIED');
          }
        } finally {
          await customer.dispose();
        }
      });

      await test.step('nothing was written by any refusal', async () => {
        check();
      });

      await test.step('paired positive control: M records a request on P and adds a note on Q', async () => {
        await requestedOrder(mod.session, p);
        await notedOrder(mod.session, q);
      });
    });
});

test.describe('API-43-03 refusal matrix', () => {
  test('API-43-03 single-cause 409s share one body; 400 and 415 rows; R1 unchanged; accepted request and note',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request refusals');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const out = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const open = await requestedOrder(mod.session, await outOrder(mod.session, await plainOrder(api, k, products), d1));
      const noRequest = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const ready = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const delivered = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const watched = [out, open, noRequest, ready, delivered].map((order) => order.trackingNumber);
      const check = untouched(watched);
      const api43 = cancellationRequestApi(mod.session);
      const note = syntheticRequestNote();
      const requestPath = (order: { orderId: string }) => cancellationRequestRoutes.request(order.orderId);
      const notePath = (order: { orderId: string }) => cancellationRequestRoutes.note(order.orderId);
      const version = (order: { trackingNumber: string }) => orderVersion(order.trackingNumber);
      const sendRequest = (order: { orderId: string }, body: unknown) => api43.raw(requestPath(order), JSON.stringify(body));
      const sendNote = (order: { orderId: string }, body: unknown) => api43.raw(notePath(order), JSON.stringify(body));
      const invalid = async (response: APIResponse) => expectStaffError(response, 400, 'INVALID_REQUEST');

      await test.step('a stale version, a Ready Order, a Delivered Order, a second request and a note without a request: 409', async () => {
        const stale = await api43.note(open, version(open) - 1, syntheticCoordinationNote());
        const onReady = await api43.request(ready, version(ready), 'CUSTOMER_REQUEST', note);
        const onDelivered = await api43.request(delivered, version(delivered), 'CUSTOMER_REQUEST', note);
        const second = await api43.request(open, version(open), 'STORE_CAUSED', note);
        const withoutRequest = await api43.note(noRequest, version(noRequest), syntheticCoordinationNote());
        const bodies: Record<string, unknown>[] = [];
        for (const answer of [stale, onReady, onDelivered, second, withoutRequest]) {
          await expectStaffError(answer, 409, 'STALE_UPDATE');
          bodies.push(await bodyWithoutRequestId(answer));
        }
        for (const body of bodies.slice(1)) expect(body, 'the 409 bodies are equal apart from requestId').toEqual(bodies[0]);
      });

      await test.step('a blank note, a lower-case reason, a status key, a missing reason, a long note, a control character: 400', async () => {
        const valid = requestBody(version(out), 'CUSTOMER_REQUEST', note);
        const withoutReason = { ...valid };
        delete withoutReason.reason;
        const rows: Record<string, unknown>[] = [
          { ...valid, note: '   ' },
          { ...valid, reason: 'customer_request' },
          { ...valid, status: 'RETURNED' },
          withoutReason,
          { ...valid, note: 'x'.repeat(requestNoteMaxLength + 1) },
          { ...valid, note: 'bad\u0001note' },
        ];
        for (const body of rows) await invalid(await sendRequest(out, body));
      });

      await test.step('a blank note and a status key on the note route: 400', async () => {
        const valid = noteBody(version(open), syntheticCoordinationNote());
        await invalid(await sendNote(open, { ...valid, note: '   ' }));
        await invalid(await sendNote(open, { ...valid, status: 'RETURNED' }));
      });

      await test.step('unparseable JSON: 400; a bad body on a Delivered Order is 400, not 409 (check order)', async () => {
        await invalid(await api43.raw(requestPath(out), '{"version":'));
        await invalid(await sendRequest(delivered, { ...requestBody(version(delivered), 'CUSTOMER_REQUEST', note), note: '   ' }));
      });

      await test.step('a non-JSON type: 415 on both routes', async () => {
        await expectStaffError(await api43.raw(requestPath(out), JSON.stringify(requestBody(version(out), 'CUSTOMER_REQUEST', note)),
          'text/plain'), 415, 'INVALID_REQUEST', false);
        await expectStaffError(await api43.raw(notePath(open), JSON.stringify(noteBody(version(open), note)), 'text/plain'),
          415, 'INVALID_REQUEST', false);
      });

      await test.step('nothing written by any refusal: versions, request rows and the R1 fingerprint are unchanged', async () => {
        check();
      });

      await test.step('paired positive control: one accepted request and one accepted note, R1 still unchanged', async () => {
        await requestedOrder(mod.session, out);
        await notedOrder(mod.session, open);
      });
    });
});
