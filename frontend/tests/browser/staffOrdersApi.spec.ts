import { randomUUID } from 'node:crypto';
import { apiStaff } from './apiSession';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import { orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, syntheticRecipient } from './checkoutSupport';
import {
  awaitDeliveryState, notificationRowCounts, notificationStatus, notificationStatusBody, parseCapturedMessage,
} from './notificationStatus';
import { expectSame, expectSameNotFound, holdsAny } from './orderHistorySupport';
import { ProfileApi, storedProfile } from './profileSupport';
import { word } from './searchSupport';
import {
  acceptedSnapshot, captureNames, expectQueueResponse, expectStaffDetailResponse, expectStaffError, newCaptures,
  orderEventCounts, orderVersion, queueHit, queueQuery, signInFor, staffOrderRoutes, staffOrdersApi, staffOrdersCopy,
  staffQueuePageSize, statusEvents, storedOrderOf, type QueueFilter,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 34 T5 API specs (E2E-34-04, 06): the staff Order contract, its bounds and projections, read-only reads, and
 * the confirmation message channels, against the real jar and PostgreSQL. No Tracking Number, Order id, password or
 * contact is written to a title or log; assertion messages name the step.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the queue route
 * answers 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t34', '@t34-T5', ...extra] });

/** Tables a staff read never writes, without the session tables and the ones Ticket 26's worker updates on its own. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];

test.describe('E2E-34-04 API contract, bounds, projections and read-only reads', () => {
  test('E2E-34-04 the staff Order API answers exact projections, bounds its input and never writes on a read',
    t5('@security'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Contract ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} contract`, '23.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const g = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber;
      const k = await registerThroughApi(api);
      const a = (await placeAccountOrderThroughApi(api, k, lines, syntheticRecipient())).order.trackingNumber;
      const [gId, aId] = [orderIdOf(g), orderIdOf(a)];
      const kId = storedProfile(k.username).id;
      const adm = await apiStaff(api, 'ADMIN');
      const mod = await apiStaff(api, 'MODERATOR');
      const [admApi, modApi] = [staffOrdersApi(adm.session), staffOrdersApi(mod.session)];
      const acceptedG = acceptedSnapshot([g]);
      try {
        await test.step('queue and detail: exact keys, no profile data, one projection for Admin and Moderator', async () => {
          for (const filter of ['PLACED', 'CONFIRMED', 'ALL'] as QueueFilter[]) {
            const page = await expectQueueResponse(await modApi.queue(queueQuery(filter, 0)), { page: 0, status: filter });
            expect(page.items.length, `${filter}: at most one page`).toBeLessThanOrEqual(staffQueuePageSize);
          }
          const gHit = await queueHit(mod.session, g, 'PLACED');
          const aHit = await queueHit(adm.session, a, 'PLACED');
          expect([gHit.item.orderType, aHit.item.orderType], 'derived order types').toEqual(['GUEST', 'ACCOUNT']);
          expect(gHit.item.id === gId && aHit.item.id === aId, 'the items carry the Order ids').toBe(true);
          expect(aHit.item.total, 'the stored total').toBe(storedOrderOf(a).originalTotal);

          const byAdmin = await admApi.detail(aId);
          const byModerator = await modApi.detail(aId);
          const adminView = await expectStaffDetailResponse(byAdmin, storedOrderOf(a), { id: aId });
          const moderatorView = await expectStaffDetailResponse(byModerator, storedOrderOf(a), { id: aId });
          expectSame(adminView, moderatorView, 'the Admin and Moderator details are identical');
          const texts = [await byAdmin.text(), await byModerator.text(), await (await modApi.queue(queueQuery('ALL'))).text()];
          expect(texts.some((text) => holdsAny(text, [k.username, k.email, k.mobile, kId])),
            'no username, email, profile mobile or user id of the Customer').toBe(false);
          await expectStaffDetailResponse(await modApi.detail(gId), storedOrderOf(g), { id: gId });
        });

        await test.step('bad queries answer 400 echoing nothing; a page past the end answers 200 with no items', async () => {
          const marker = `probe${randomUUID().slice(0, 8)}`;
          const bad = [
            '?status=placed', `?status=${marker}`, '?status=SHIPPED', '?page=-1', `?page=${marker}`, '?page=1.5',
            '?size=20', '?status=PLACED&size=5', `?${marker}=1`, '?status=PLACED&status=CONFIRMED',
            '?page=0&page=1',
          ];
          for (const [index, query] of bad.entries()) {
            const response = await modApi.queue(query);
            expect((await response.text()).includes(marker), `bad query ${index} echoes nothing`).toBe(false);
            await expectStaffError(response, 400, 'INVALID_REQUEST');
          }
          const first = await expectQueueResponse(await modApi.queue(queueQuery('PLACED', 0)), { page: 0, status: 'PLACED' });
          const beyond = Math.ceil(first.totalItems / staffQueuePageSize) + 1;
          const past = await expectQueueResponse(await modApi.queue(queueQuery('PLACED', beyond)),
            { page: beyond, status: 'PLACED' });
          expect(past.items, 'no items past the end').toEqual([]);
          expect(past.totalItems, 'the real totalItems').toBe(first.totalItems);
        });

        await test.step('an unknown, upper-case or malformed id answers the same 404', async () => {
          await expectSameNotFound([
            await modApi.detail(randomUUID()), await modApi.detail(gId.toUpperCase()), await modApi.detail('not-a-uuid'),
            await modApi.confirm(randomUUID(), 0), await modApi.confirm('not-a-uuid', 0),
          ], [g, a]);
        });

        await test.step('bad confirm bodies answer 400, a non-JSON type 415; G is unchanged', async () => {
          const send = (data: string, type = 'application/json') =>
            modApi.raw('POST', staffOrderRoutes.confirm(gId), data, { 'Content-Type': type });
          const bodies = [
            '', '{}', 'null', '[0]', '{"version":', '{"version":"0"}', '{"version":-1}', '{"version":0.5}',
            '{"version":null}', '{"version":0,"status":"CONFIRMED"}',
            `{"version":0}${' '.repeat(17_000)}`,
          ];
          for (const [index, body] of bodies.entries()) {
            const response = await send(body);
            expect(response.status(), `bad body ${index}`).toBe(400);
            await expectStaffError(response, 400, 'INVALID_REQUEST');
          }
          await expectStaffError(await send('{"version":0}', 'text/plain'), 415, 'INVALID_REQUEST');
          await expectStaffError(await send('version=0', 'application/x-www-form-urlencoded'), 415, 'INVALID_REQUEST');
          expect(storedOrderOf(g).status, 'G is still Placed').toBe('PLACED');
          expect(orderVersion(g), 'G\'s version is unchanged').toBe(0);
          expect(statusEvents(g), 'G has no audit row').toEqual([]);
          expectSame(acceptedSnapshot([g]), acceptedG, 'G\'s accepted values are unchanged');
        });

        await test.step('a batch of queue and detail reads writes nothing', async () => {
          expect((await adm.session.refresh()).status(), 'the Admin token is fresh').toBe(200);
          expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
          const before = tableFingerprints(readOnlyExclusions);
          for (const session of [adm.session, mod.session]) {
            const reads = staffOrdersApi(session);
            for (const query of [queueQuery('PLACED'), queueQuery('CONFIRMED'), queueQuery('ALL'), queueQuery('PLACED', 1)]) {
              expect((await reads.queue(query)).status(), 'a queue read').toBe(200);
            }
            for (const id of [gId, aId]) expect((await reads.detail(id)).status(), 'a detail read').toBe(200);
          }
          expect(tableFingerprints(readOnlyExclusions), 'no table changed during the reads').toEqual(before);
        });
      } finally {
        await adm.session.dispose();
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-34-06 confirmation message channels and content', () => {
  test('E2E-34-06 a confirmation emails an account Order\'s Customer once; no email means no message',
    t5('@cross-26-34'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API and capture files only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Channels ${token()}`);
      // Under 1,000 with the fee, so no message format adds a thousands separator.
      const p = await seedCartProduct(admin, category.id, `${word()} channels`, '41.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const k = await registerThroughApi(api);
      const a = (await placeAccountOrderThroughApi(api, k, lines, syntheticRecipient())).order.trackingNumber;
      const j = await registerThroughApi(api);
      const cleared = await ProfileApi.forUser(api, j).save({ email: null });
      expect(cleared.email, 'J has no email').toBeNull();
      const j1 = (await placeAccountOrderThroughApi(api, j, lines, syntheticRecipient())).order.trackingNumber;
      const mod = await apiStaff(api, 'MODERATOR');
      const signInMod = signInFor(mod.user);
      const directory = process.env[testNotificationCaptureVariable];
      expect(directory, 'the run capture directory from the test API setup').toBeTruthy();
      try {
        await awaitDeliveryState(signInMod, a, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
        await awaitDeliveryState(signInMod, a, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
        await awaitDeliveryState(signInMod, j1, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
        const baseline = captureNames(directory!);

        const reads = staffOrdersApi(mod.session);
        for (const trackingNumber of [a, j1]) {
          const id = orderIdOf(trackingNumber);
          const body = await expectStaffDetailResponse(await reads.confirm(id, 0), storedOrderOf(trackingNumber), { id });
          expect(body.status, 'confirmed').toBe('CONFIRMED');
        }

        const email = await awaitDeliveryState(signInMod, a, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_CONFIRMED');
        expect(email, 'sent at the first attempt').toMatchObject({ state: 'SENT', attempts: 1 });
        const aStatus = notificationStatusBody((await notificationStatus(await signInMod(), a)).body);
        const confirmation = aStatus.events.filter((event) => event.type === 'ORDER_CONFIRMED');
        expect(confirmation, 'one ORDER_CONFIRMED event').toHaveLength(1);
        expect(confirmation[0].deliveries.map((delivery) => delivery.channel), 'EMAIL only, no SMS').toEqual(['EMAIL']);
        expect(notificationRowCounts(a), 'A: placement SMS and email, confirmation email').toEqual({ outbox: 2, deliveries: 3 });

        const added = newCaptures(directory!, baseline);
        const ours = added.filter((file) => file.text.includes(a));
        expect(ours, 'exactly one new capture file holds A\'s Tracking Number').toHaveLength(1);
        const message = parseCapturedMessage(ours[0]);
        expect(message.channel, 'an email').toBe('EMAIL');
        expect(message.subject === staffOrdersCopy.confirmationSubject(a), 'the English confirmation subject').toBe(true);
        expect(message.recipient === k.email, 'to K\'s email').toBe(true);
        expect(message.text.includes(mod.user.username), 'no staff name in the message').toBe(false);

        expect(storedOrderOf(j1).status, 'J1 is Confirmed').toBe('CONFIRMED');
        expect(statusEvents(j1), 'J1 has one audit row').toHaveLength(1);
        expect(orderEventCounts(j1), 'no confirmation event without an email').toEqual({ ORDER_PLACED: 1 });
        const jStatus = notificationStatusBody((await notificationStatus(await signInMod(), j1)).body);
        expect(jStatus.events.map((event) => event.type), 'J1 lists its placement only').toEqual(['ORDER_PLACED']);
        expect(notificationRowCounts(j1), 'J1: the placement SMS only').toEqual({ outbox: 1, deliveries: 1 });
        expect(added.some((file) => file.text.includes(j1)), 'no new capture holds J1\'s Tracking Number').toBe(false);

        const refused = await notificationStatus(await signInFor(k)(), a);
        expect(refused.response.status, 'a Customer cannot read the notification status').toBe(403);
        expect((refused.body as { code?: unknown } | null)?.code, 'ACCESS_DENIED').toBe('ACCESS_DENIED');
      } finally {
        await mod.session.dispose();
      }
    });
});
