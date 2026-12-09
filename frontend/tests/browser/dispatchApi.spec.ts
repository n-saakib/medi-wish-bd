import { randomUUID } from 'node:crypto';
import { apiCustomer, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  assignmentRows, confirmOrder, deliveryItems, deliveryPerson, dispatchApi, dispatchedRevision, dispatchRoutes,
  expectDeliveryItem, expectDeliveryItemResponse, expectDeliveryPageResponse, expectDeliveryPeopleResponse, readyOrder,
  userIdOf,
} from './dispatchSupport';
import { flaggedOrder, moneyFingerprint, plainOrder, reviewApi, seedReviewProducts } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaffError, expectStaleAnswer, orderEventCounts, orderVersion, staffDetailKeys,
  staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 40 T5 API specs (API-40-01…03): the dispatch and delivery contract against the packaged jar and PostgreSQL.
 * Chrome only: the browser engine is irrelevant to an API answer. No Tracking Number, Order id, password, recipient or
 * contact is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the
 * delivery-people, ready and delivery routes answer 404 (or 403 through CSRF).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t40', '@t40-T5', ...extra] });

/** Tables a read or a refused command never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];

test.describe('API-40-01 ready → pickup shapes', () => {
  test('API-40-01 delivery people, ready, the delivery list, pickup and the staff detail answer exact projections',
    t5('@cross-34-40'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch contract');
      const k = await registerThroughApi(api);
      const p = await plainOrder(api, k, products);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const money = moneyFingerprint(p.trackingNumber);

      await test.step('delivery people lists D1 by username; the read writes nothing', async () => {
        expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
        const before = tableFingerprints(readOnlyExclusions);
        const people = await expectDeliveryPeopleResponse(await dispatchApi(mod.session).deliveryPeople());
        expect(people.items.some((person) => person.id === d1.id && person.username === d1.user.username),
          'D1 is offered').toBe(true);
        expect(people.items.some((person) => person.username === mod.user.username), 'the Moderator is not').toBe(false);
        expect(tableFingerprints(readOnlyExclusions), 'the read changed no table').toEqual(before);
      });

      let readyVersion = -1;
      await test.step('M confirms and marks P ready for D1: the answer is the detail with deliveryPerson and assignments', async () => {
        const confirmed = await confirmOrder(mod.session, p);
        const answer = await dispatchApi(mod.session).ready(p.orderId, confirmed.version, d1.id);
        const body = await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber),
          { id: p.orderId, version: orderVersion(p.trackingNumber) });
        expect(body.status, 'Ready for delivery').toBe('READY_FOR_DELIVERY');
        expect(body.deliveryPerson, 'assigned to D1').toEqual({ username: d1.user.username, eligible: true });
        expect(body.assignments.map((entry) => [entry.deliveryPerson, entry.actor]), 'one assignment by M')
          .toEqual([[d1.user.username, mod.user.username]]);
        const keys = Object.keys(body);
        expect(keys.indexOf('deliveryPerson') > keys.indexOf('reviews') && keys.indexOf('assignments') > keys.indexOf('reviews')
          && keys.indexOf('guestAccess') > keys.indexOf('assignments'), 'the new keys follow reviews, before guestAccess')
          .toBe(true);
        expect([...keys].sort(), 'exact staff detail keys').toEqual(staffDetailKeys);
        readyVersion = body.version;
        expect(orderEventCounts(p.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'no notice at Ready').toBeUndefined();
      });

      await test.step('D1 lists exactly P, ready with pickup allowed; the read writes nothing', async () => {
        expect((await d1.session.refresh()).status(), 'the DeliveryPerson token is fresh').toBe(200);
        const before = tableFingerprints(readOnlyExclusions);
        const page = await expectDeliveryPageResponse(await dispatchApi(d1.session).deliveryOrders('READY_FOR_DELIVERY'),
          { status: 'READY_FOR_DELIVERY', page: 0 });
        expect(page.items.map((item) => item.id), 'exactly P').toEqual([p.orderId]);
        expectDeliveryItem(page.items[0], { stored: storedOrderOf(p.trackingNumber), pickupAllowed: true, version: readyVersion });
        const out = await expectDeliveryPageResponse(await dispatchApi(d1.session).deliveryOrders('OUT_FOR_DELIVERY'),
          { status: 'OUT_FOR_DELIVERY', page: 0 });
        expect(out.items, 'nothing on the way').toEqual([]);
        expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
      });

      await test.step('D1 picks P up: the answer is the item, Out for delivery, no pickup allowed', async () => {
        const item = await expectDeliveryItemResponse(await dispatchApi(d1.session).pickup(p.orderId, readyVersion),
          { id: p.orderId, status: 'OUT_FOR_DELIVERY', pickupAllowed: false, version: orderVersion(p.trackingNumber) });
        expect(item.cashToCollect, 'cash to collect is the Order total').toBe(storedOrderOf(p.trackingNumber).originalTotal);
        expect((await deliveryItems(d1.session, 'OUT_FOR_DELIVERY')).map((entry) => entry.id), 'P is on the way')
          .toEqual([p.orderId]);
        expect(await deliveryItems(d1.session, 'READY_FOR_DELIVERY'), 'nothing left to pick up').toEqual([]);
      });

      await test.step('M reads the detail and the database: history, dispatched revision, one notice, money unchanged', async () => {
        const body = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p.orderId),
          storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
        expect(body.history.map((entry) => [entry.status, entry.actor]), 'placed, confirmed, ready by M, out by D1')
          .toEqual([['PLACED', null], ['CONFIRMED', mod.user.username], ['READY_FOR_DELIVERY', mod.user.username],
            ['OUT_FOR_DELIVERY', d1.user.username]]);
        expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'one status row per transition')
          .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
        expect(assignmentRows(p.trackingNumber).map((row) => [row.deliveryPerson, row.actor, row.hasRequestId]),
          'one assignment row').toEqual([[d1.user.username, mod.user.username, true]]);
        expect(dispatchedRevision(p.trackingNumber), 'dispatched revision 1').toBe(1);
        expect(orderEventCounts(p.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'one pickup notice').toBe(1);
        expectSame(moneyFingerprint(p.trackingNumber), money, 'the accepted money is unchanged');
      });
    });
});

test.describe('API-40-02 visibility without leaks', () => {
  test('API-40-02 another DeliveryPerson, staff, a Customer and anonymous see nothing of P',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch visibility');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const customer = await apiCustomer(api);
      const p = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const before = tableFingerprints(readOnlyExclusions);

      await test.step('D2 does not list P; its pickup of P and of a random id answer the same 404', async () => {
        expect(await deliveryItems(d2.session, 'READY_FOR_DELIVERY'), 'D2 has nothing').toEqual([]);
        const own = await dispatchApi(d2.session).pickup(p.orderId, p.version);
        const unknown = await dispatchApi(d2.session).pickup(randomUUID(), p.version);
        await expectStaffError(own, 404, 'NOT_FOUND');
        await expectStaffError(unknown, 404, 'NOT_FOUND');
        const strip = async (response: typeof own) => {
          const body = JSON.parse(await response.text()) as Record<string, unknown>;
          delete body.requestId;
          return body;
        };
        expect(await strip(own), 'identical bodies apart from the request id').toEqual(await strip(unknown));
      });

      await test.step('the Moderator sees an empty list and gets 404 on pickup; Customer 403; anonymous 401', async () => {
        for (const status of ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'] as const) {
          const page = await expectDeliveryPageResponse(await dispatchApi(mod.session).deliveryOrders(status), { status, page: 0 });
          expect(page.items, `the Moderator's ${status} list is empty`).toEqual([]);
        }
        await expectStaffError(await dispatchApi(mod.session).pickup(p.orderId, p.version), 404, 'NOT_FOUND');
        await expectStaffError(await dispatchApi(customer.session).deliveryOrders('READY_FOR_DELIVERY'), 403, 'ACCESS_DENIED');
        await expectStaffError(await dispatchApi(customer.session).pickup(p.orderId, p.version), 403, 'ACCESS_DENIED');
        await expectStaffError(await api.get(`${apiUrl}${dispatchRoutes.deliveryList('READY_FOR_DELIVERY')}`), 401,
          'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.post(`${apiUrl}${dispatchRoutes.pickup(p.orderId)}`,
          { headers: { 'Content-Type': 'application/json' }, data: JSON.stringify({ version: p.version }) }), 401,
        'AUTHENTICATION_REQUIRED');
        await expectStaffError(await dispatchApi(d1.session).deliveryPeople(), 403, 'ACCESS_DENIED');
        await expectStaffError(await dispatchApi(d1.session).ready(p.orderId, p.version, d1.id), 403, 'ACCESS_DENIED');
        expect(tableFingerprints(readOnlyExclusions), 'no table changed').toEqual(before);
      });

      await test.step('positive control: D1 lists exactly P', async () => {
        expect((await deliveryItems(d1.session, 'READY_FOR_DELIVERY')).map((item) => item.id), 'exactly P')
          .toEqual([p.orderId]);
      });
    });
});

test.describe('API-40-03 refusal matrix on the packaged build', () => {
  test('API-40-03 the gate, a stale version, a wrong status, an ineligible or same assignee and bad bodies are refused',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch refusals');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const f = await readyOrder(mod.session, await flaggedOrder(api, k, products), d1);
      const p = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const c = await plainOrder(api, k, products);
      await confirmOrder(mod.session, c);
      const modApi = dispatchApi(mod.session);
      const json = { 'Content-Type': 'application/json' };
      expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      expect((await d1.session.refresh()).status(), 'the DeliveryPerson token is fresh').toBe(200);
      const before = tableFingerprints(readOnlyExclusions);

      await test.step('409 STALE_UPDATE, each at the current version with one cause', async () => {
        const listed = (await deliveryItems(d1.session, 'READY_FOR_DELIVERY')).find((item) => item.id === f.orderId);
        expect(listed?.pickupAllowed, 'F is listed with pickup not allowed').toBe(false);
        const fVersion = listed!.version;
        expect(fVersion, 'the listed version is current').toBe(orderVersion(f.trackingNumber));
        await expectStaleAnswer(await dispatchApi(d1.session).pickup(f.orderId, fVersion));
        expect(orderVersion(f.trackingNumber), 'the gate refusal kept the version').toBe(fVersion);
        await expectStaleAnswer(await dispatchApi(d1.session).pickup(p.orderId, p.version + 5));
        await expectStaleAnswer(await modApi.ready(p.orderId, p.version, d2.id));
        // A Moderator is never eligible (OD1), an unknown id never exists.
        await expectStaleAnswer(await modApi.ready(c.orderId, orderVersion(c.trackingNumber), userIdOf(mod.user.username)));
        await expectStaleAnswer(await modApi.ready(c.orderId, orderVersion(c.trackingNumber), randomUUID()));
        await expectStaleAnswer(await modApi.assignment(p.orderId, p.version, d1.id));
      });

      await test.step('400 and 415 for bad bodies', async () => {
        await expectStaffError(await modApi.raw('POST', dispatchRoutes.ready(c.orderId),
          JSON.stringify({ version: orderVersion(c.trackingNumber) }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await modApi.raw('POST', dispatchRoutes.ready(c.orderId),
          JSON.stringify({ version: orderVersion(c.trackingNumber), deliveryPersonId: d1.id.toUpperCase() }), json),
        400, 'INVALID_REQUEST');
        await expectStaffError(await dispatchApi(d1.session).raw('POST', dispatchRoutes.pickup(p.orderId),
          JSON.stringify({ version: p.version, extra: 1 }), json), 400, 'INVALID_REQUEST');
        await expectStaffError(await dispatchApi(d1.session).raw('GET', `${dispatchRoutes.deliveryOrders}?status=CANCELLED`),
          400, 'INVALID_REQUEST');
        await expectStaffError(await dispatchApi(d1.session).raw('POST', dispatchRoutes.pickup(p.orderId),
          JSON.stringify({ version: p.version }), { 'Content-Type': 'text/plain' }), 415, 'INVALID_REQUEST', false);
      });

      await test.step('no refusal wrote anything', async () => {
        expect(tableFingerprints(readOnlyExclusions), 'no table changed during the refusals').toEqual(before);
        expect(orderEventCounts(f.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'no notice for F').toBeUndefined();
        expect(dispatchedRevision(f.trackingNumber), 'F not dispatched').toBeNull();
      });

      await test.step('positive control: one accepted pickup of P, then the replay is 409', async () => {
        await expectDeliveryItemResponse(await dispatchApi(d1.session).pickup(p.orderId, p.version),
          { id: p.orderId, status: 'OUT_FOR_DELIVERY' });
        await expectStaleAnswer(await dispatchApi(d1.session).pickup(p.orderId, p.version));
        expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY'), 'one pickup row')
          .toHaveLength(1);
        await expectStaffDetailResponse(await reviewApi(mod.session).approve(f.orderId, orderVersion(f.trackingNumber)),
          storedOrderOf(f.trackingNumber), { id: f.orderId, review: 'APPROVED', version: orderVersion(f.trackingNumber) });
      });
    });
});
