import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import { ApiSession, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  cancelApi, cancellationRoutes, cancelledOrder, cancellationRow, cutoffApi, defaultCutoff, expectCancelledDetail,
  expectCancelledHistory, expectCancelledTracked, expectRefusal, expectSettingResponse, guestSession, readCutoff,
  syntheticCancelReason,
} from './cancellationSupport';
import { failedOrder, outOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, readyOrder } from './dispatchSupport';
import { expectTrackedOrder, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectDetailResponse, expectSame, historyApi } from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { tableFingerprints } from './testApi';

/**
 * Ticket 38 T5 API specs (API-38-01…03): the cancellation contract against the packaged jar and PostgreSQL. Chrome only:
 * the browser engine is irrelevant to an API answer. No Tracking Number, Order id, password, recipient or reason is
 * written to a title or message. API-38-01 changes the cutoff and restores the default in `finally`.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the cancel and
 * cutoff routes answer 404 (or 403 through CSRF).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t38', '@t38-T5', ...extra] });

/** Tables a read never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };

async function bodyWithoutRequestId(response: APIResponse): Promise<Record<string, unknown>> {
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  delete body.requestId;
  return body;
}

test.describe('API-38-01 cancellation shapes', () => {
  test('API-38-01 customer, guest and staff cancels and the cutoff setting answer exact projections; reads change nothing',
    t5('@cross-33-38', '@cross-30-38', '@cross-34-38'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel contract');
      const k = await registerThroughApi(api);
      const kAuth = ProfileApi.forUser(api, k);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const p1 = await plainOrder(api, k, products);
      const p2 = await plainOrder(api, k, products);
      const g = await guestReviewOrder(playwright, 'plain', products);
      const guest = await guestSession(playwright, g);
      try {
        await test.step('reads: K\'s detail and G\'s view carry cancellation SELF_SERVICE and no version; nothing written', async () => {
          const before = tableFingerprints(readOnlyExclusions);
          await expectDetailResponse(await historyApi(kAuth).detail(p1.orderId), storedOrderOf(p1.trackingNumber),
            { id: p1.orderId, placedAt: p1.placedAt, cancellation: 'SELF_SERVICE' });
          const tracked = await trackingApi(guest).current();
          expect(tracked.status(), 'the guest view').toBe(200);
          expectTrackedOrder(await tracked.json(), storedOrderOf(g.trackingNumber), { placedAt: g.placedAt, cancellation: 'SELF_SERVICE' });
          const setting = await expectSettingResponse(await cutoffApi(adm.session).read());
          expect(setting.cutoff, 'the default cutoff').toBe(defaultCutoff);
          expect(tableFingerprints(readOnlyExclusions), 'the reads changed no table').toEqual(before);
        });

        await test.step('K cancels P1 with {}: an account OrderDetail, CANCELLED, NONE; a customer status row', async () => {
          await expectCancelledDetail(await cancelApi.customer(kAuth, p1.orderId), p1);
          expect(cancellationRow(p1.trackingNumber), 'the customer row').toMatchObject({
            fromStatus: 'PLACED', actor: null, byCustomer: true, note: null, hasRequestId: true, orderVersion: 1 });
          const staff = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p1.orderId),
            storedOrderOf(p1.trackingNumber), { id: p1.orderId });
          expectCancelledHistory(staff, { byCustomer: true });
        });

        await test.step('G cancels through the guest route with CSRF and {}: a TrackedOrder, CANCELLED, NONE', async () => {
          await expectCancelledTracked(await cancelApi.guest(guest), g);
          expect(cancellationRow(g.trackingNumber), 'the guest row has the customer shape').toMatchObject({
            fromStatus: 'PLACED', actor: null, byCustomer: true, note: null });
        });

        await test.step('M cancels P2 with {version, reason}: a staff OrderDetail with byCustomer false and the note', async () => {
          const reason = `  ${syntheticCancelReason()}  `;
          const staff = await expectStaffDetailResponse(
            await cancelApi.staff(mod.session, p2.orderId, orderVersion(p2.trackingNumber), reason),
            storedOrderOf(p2.trackingNumber), { id: p2.orderId });
          expectCancelledHistory(staff, { byCustomer: false, actor: mod.user.username, note: reason });
          expect(cancellationRow(p2.trackingNumber), 'the staff row').toMatchObject({
            fromStatus: 'PLACED', actor: mod.user.username, byCustomer: false, note: reason.trim() });
        });

        await test.step('settings PUT echoes the value and lists the change newest first; restored to the default', async () => {
          const changed = await expectSettingResponse(await cutoffApi(adm.session).set('OUT_FOR_DELIVERY'));
          expect(changed.cutoff).toBe('OUT_FOR_DELIVERY');
          expect(changed.changes[0], 'the newest change').toMatchObject({
            oldCutoff: defaultCutoff, newCutoff: 'OUT_FOR_DELIVERY', actor: adm.user.username });
          const restored = await expectSettingResponse(await cutoffApi(adm.session).set(defaultCutoff));
          expect(restored.cutoff).toBe(defaultCutoff);
        });
      } finally {
        if ((await readCutoff(adm.session)).cutoff !== defaultCutoff) await cutoffApi(adm.session).set(defaultCutoff);
        await guest.dispose();
      }
    });
});

test.describe('API-38-02 denied paths', () => {
  test('API-38-02 another owner, a random id, wrong roles, anonymous callers and a guest without access are refused',
    t5('@security'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel denied');
      const k = await registerThroughApi(api);
      const k2 = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await plainOrder(api, k, products);
      const anonymous = await playwright.request.newContext();
      try {
        await test.step('K2 on K\'s Order and on a random id: identical 404 bodies; nothing written', async () => {
          const k2Auth = ProfileApi.forUser(api, k2);
          const other = await cancelApi.customer(k2Auth, p.orderId);
          const random = await cancelApi.customer(k2Auth, randomUUID());
          await expectStaffError(other, 404, 'NOT_FOUND');
          await expectStaffError(random, 404, 'NOT_FOUND');
          expect(await bodyWithoutRequestId(other), 'identical 404 bodies').toEqual(await bodyWithoutRequestId(random));
          expect(cancellationRow(p.trackingNumber), 'nothing written').toBeNull();
        });

        await test.step('staff cancel as a Customer and as a DeliveryPerson: 403; settings as a Moderator: 403', async () => {
          const version = orderVersion(p.trackingNumber);
          const customer = await ApiSession.signIn(k);
          try {
            await expectStaffError(await cancelApi.staff(customer, p.orderId, version, syntheticCancelReason()), 403, 'ACCESS_DENIED');
          } finally {
            await customer.dispose();
          }
          await expectStaffError(await cancelApi.staff(d1.session, p.orderId, version, syntheticCancelReason()), 403, 'ACCESS_DENIED');
          await expectStaffError(await cutoffApi(mod.session).read(), 403, 'ACCESS_DENIED');
          await expectStaffError(await cutoffApi(mod.session).set('CONFIRMED'), 403, 'ACCESS_DENIED');
          expect(orderVersion(p.trackingNumber), 'the version is unchanged').toBe(version);
        });

        await test.step('anonymous callers (JSON body {}) get 401 on every new route', async () => {
          const version = orderVersion(p.trackingNumber);
          for (const [route, data] of [
            [cancellationRoutes.customerCancel(p.orderId), '{}'],
            [cancellationRoutes.staffCancel(p.orderId), JSON.stringify({ version, reason: syntheticCancelReason() })],
            [cancellationRoutes.cutoff, JSON.stringify({ cutoff: 'CONFIRMED' })],
          ] as const) {
            const method = route === cancellationRoutes.cutoff ? 'PUT' : 'POST';
            await expectStaffError(await cancelApi.anonymous(anonymous, route, data, method), 401, 'AUTHENTICATION_REQUIRED', false);
          }
          await expectStaffError(await cancelApi.anonymous(anonymous, cancellationRoutes.cutoff, '', 'GET'), 401,
            'AUTHENTICATION_REQUIRED', false);
        });

        await test.step('the guest route with a valid CSRF pair but no access cookie: 401; nothing written', async () => {
          await expectStaffError(await cancelApi.guest(anonymous), 401, 'AUTHENTICATION_REQUIRED', false);
          expect(cancellationRow(p.trackingNumber), 'nothing written').toBeNull();
        });

        await test.step('positive control: K cancels P', async () => {
          await expectCancelledDetail(await cancelApi.customer(ProfileApi.forUser(api, k), p.orderId), p);
        });
      } finally {
        await anonymous.dispose();
      }
    });
});

test.describe('API-38-03 refusal matrix', () => {
  test('API-38-03 single-cause 409s share one body naming no cutoff; 400 and 415 rows; money unchanged',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel refusals');
      const k = await registerThroughApi(api);
      const kAuth = ProfileApi.forUser(api, k);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      expect((await readCutoff(adm.session)).cutoff, 'the default cutoff').toBe(defaultCutoff);
      const ready = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const failed = await failedOrder(mod.session, await plainOrder(api, k, products), d1);
      const cancelled = await cancelledOrder(kAuth, await plainOrder(api, k, products));
      const out = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const placed = await plainOrder(api, k, products);
      const watched = [ready, failed, cancelled, out, placed];
      const money = Object.fromEntries(watched.map((order) => [order.trackingNumber, moneyFingerprint(order.trackingNumber)]));
      const versions = Object.fromEntries(watched.map((order) => [order.trackingNumber, orderVersion(order.trackingNumber)]));
      const events = Object.fromEntries(watched.map((order) => [order.trackingNumber, statusEvents(order.trackingNumber)]));

      await test.step('K on Ready (past the cutoff), on Failed and on Cancelled: 409 with one body except requestId', async () => {
        const pastCutoff = await expectRefusal(await cancelApi.customer(kAuth, ready.orderId));
        const onFailed = await expectRefusal(await cancelApi.customer(kAuth, failed.orderId));
        const onCancelled = await expectRefusal(await cancelApi.customer(kAuth, cancelled.orderId));
        expect(pastCutoff, 'the past-cutoff body equals the Failed body (K20)').toEqual(onFailed);
        expect(pastCutoff, 'the past-cutoff body equals the Cancelled body (K20)').toEqual(onCancelled);
      });

      await test.step('M on Out at the current version: 409', async () => {
        await expectStaffError(await cancelApi.staff(mod.session, out.orderId, orderVersion(out.trackingNumber),
          syntheticCancelReason()), 409, 'STALE_UPDATE');
      });

      await test.step('staff reasons empty, 501 units and with a control character: 400; settings PLACED and DELIVERED: 400', async () => {
        const version = orderVersion(ready.trackingNumber);
        for (const reason of ['', 'x'.repeat(501), 'bell\u0007']) {
          await expectStaffError(await cancelApi.staff(mod.session, ready.orderId, version, reason), 400, 'INVALID_REQUEST');
        }
        for (const cutoff of ['PLACED', 'DELIVERED']) {
          await expectStaffError(await cutoffApi(adm.session).set(cutoff), 400, 'INVALID_REQUEST');
        }
        expect((await readCutoff(adm.session)).cutoff, 'the cutoff is unchanged').toBe(defaultCutoff);
      });

      await test.step('a non-JSON type on each command: 415', async () => {
        await expectStaffError(await cancelApi.customer(kAuth, placed.orderId, '{}', 'text/plain'), 415, 'INVALID_REQUEST', false);
        await expectStaffError(await cancelApi.staffRaw(mod.session, ready.orderId,
          JSON.stringify({ version: orderVersion(ready.trackingNumber), reason: syntheticCancelReason() }), 'text/plain'),
        415, 'INVALID_REQUEST', false);
        await expectStaffError(await cutoffApi(adm.session).send(JSON.stringify({ cutoff: 'CONFIRMED' }), 'text/plain'),
          415, 'INVALID_REQUEST', false);
      });

      await test.step('nothing written by any refusal; money unchanged', async () => {
        for (const order of watched) {
          expect(orderVersion(order.trackingNumber), 'the version is unchanged').toBe(versions[order.trackingNumber]);
          expectSame(statusEvents(order.trackingNumber), events[order.trackingNumber], 'no status row was written');
          expectSame(moneyFingerprint(order.trackingNumber), money[order.trackingNumber], 'the money is unchanged');
        }
      });

      await test.step('paired positive control: K cancels the Placed Order; money still unchanged', async () => {
        await expectCancelledDetail(await cancelApi.customer(kAuth, placed.orderId, '{}', json['Content-Type']), placed);
        expectSame(moneyFingerprint(placed.trackingNumber), money[placed.trackingNumber], 'no money work on cancel');
      });
    });
});
