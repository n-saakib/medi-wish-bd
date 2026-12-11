import { randomUUID } from 'node:crypto';
import type { APIRequest, APIRequestContext } from '@playwright/test';
import { ApiSession, apiStaff, type ApiActor } from './apiSession';
import { expect, type ActorKind, type ApiActor as CatalogActor } from './catalogSupport';
import { test } from './cartSupport';
import { deliveryPerson } from './dispatchSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts, type ReviewProducts } from './manualReviewSupport';
import {
  acknowledge, awaitSent, customerMessagesPath, deliveryRowFingerprint, expectMessageResponse, failedListQuery,
  failedListTrackingNumbers, followUpBody, followUpBodyLimitBytes, followUpPath, forbiddenMessageText, maxFollowUpMessages,
  messageEvents, messagesApi, replayPaths, seedDeliveryOutcome, type MessageTriple,
} from './notificationFailuresSupport';
import {
  capturedMessages, notificationRowCounts, outcomeCodes, parseCapturedMessage,
} from './notificationStatus';
import { encodedForms } from './profileSupport';
import { expectStaffError, orderVersion, signInFor, staffOrderRoutes, storedOrderOf } from './staffOrdersSupport';
import type { StoredOrder } from './checkoutSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints, testNotificationCaptureVariable } from './testApi';
import { holdsAny } from './orderHistorySupport';
import type { Customer } from './support';
import type { FixtureOrder } from './manualReviewSupport';

/**
 * Ticket 52 T5 API specs (API-52-01…05): the customer-messages read, the failed-Orders list and the follow-up command
 * against the packaged jar and PostgreSQL. Chrome only: the browser engine is irrelevant to an API answer. The jar's
 * `capture` provider always answers `Accepted`, so failures are guarded SQL stand-ins (`seedDeliveryOutcome`) on rows
 * the real worker sent. No Tracking Number, Order id, password, recipient, contact or message text is written to a
 * title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the
 * `customer-messages` route and the `messages=FAILED` filter answer 404 and 400. Amended the same day after Ticket 41:
 * every item carries `occurrence` and the follow-up names `{event, channel, occurrence}` triples, at most 200 a request
 * (API-52-05).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t52', '@t52-T5', ...extra] });

/** Tables a read or a refused command never writes, without the session tables and the worker's tables (fingerprinted per Order). */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];

type Fixtures = {
  products: ReviewProducts; k: Customer; m: ApiActor; a: ApiActor; p: FixtureOrder; q: FixtureOrder; g: FixtureOrder;
};

/**
 * P: account Order of K, SMS seeded Not delivered (`REJECTED`); G: guest Order, SMS seeded Uncertain; Q: account Order
 * left sent. Both channels of P and Q are sent by the real worker before any assertion.
 */
async function messageOrders(
  { actors, api, playwright }: { actors: (kind: ActorKind) => Promise<CatalogActor>; api: APIRequestContext;
    playwright: { request: APIRequest } },
  label: string,
): Promise<Fixtures> {
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, label);
  const k = await registerThroughApi(api);
  const m = await apiStaff(api, 'MODERATOR');
  const a = await apiStaff(api, 'ADMIN');
  const p = await plainOrder(api, k, products);
  const q = await plainOrder(api, k, products);
  const g = await guestReviewOrder(playwright, 'plain', products);
  const signIn = signInFor(m.user);
  await awaitSent(signIn, q, 'ORDER_PLACED', ['SMS', 'EMAIL']);
  await awaitSent(signIn, p, 'ORDER_PLACED', ['EMAIL']);
  await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
  await seedDeliveryOutcome(g.trackingNumber, 'ORDER_PLACED', 'SMS', 'PROVIDER_UNKNOWN');
  return { products, k, m, a, p, q, g };
}

test.describe('API-52-01 shapes on the built artifact', () => {
  test('API-52-01 the read and the failed list answer exact, role-independent projections that change nothing',
    t5('@cross-26-52', '@cross-34-52'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const { k, m, a, p, q, g } = await messageOrders({ actors, api, playwright }, 'Message shapes');
      expect((await m.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      expect((await a.session.refresh()).status(), 'the Admin token is fresh').toBe(200);
      const before = tableFingerprints(readOnlyExclusions);
      const fingerprints = [p, q, g].map((order) => deliveryRowFingerprint(order.trackingNumber));
      const counts = [p, q, g].map((order) => notificationRowCounts(order.trackingNumber));

      await test.step('M and A read P: SMS Not delivered (refused), EMAIL Sent; the bodies are byte-identical', async () => {
        const asM = await messagesApi(m.session).messages(p.orderId);
        const asA = await messagesApi(a.session).messages(p.orderId);
        const body = await expectMessageResponse(asM, [
          { event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'REFUSED', followedUp: 'none' },
          { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, followedUp: 'none' },
        ]);
        await expectMessageResponse(asA);
        expect(await asA.text(), 'the Admin sees the Moderator\'s bytes').toBe(await asM.text());
        expect(body.items.map((item) => item.occurrence), 'each event occurs once: occurrence 1').toEqual([1, 1]);
        const text = JSON.stringify(body);
        for (const code of outcomeCodes) expect(text.includes(code), 'no raw outcome in the text').toBe(false);
        expect(text.includes('nextAttempt'), 'no next-attempt field').toBe(false);
        expect(text.includes(k.email) || text.includes(k.username), 'no customer contact or name').toBe(false);
      });

      await test.step('M reads G (Uncertain, no reason) and Q (all Sent)', async () => {
        const guest = await expectMessageResponse(await messagesApi(m.session).messages(g.orderId), [
          { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1, status: 'UNCERTAIN', reason: null, followedUp: 'none' },
        ]);
        expect(guest.items[0].occurrence, 'the guest item carries occurrence 1').toBe(1);
        await expectMessageResponse(await messagesApi(m.session).messages(q.orderId), [
          { event: 'ORDER_PLACED', channel: 'SMS', status: 'SENT', reason: null },
          { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null },
        ]);
      });

      await test.step('the failed list holds P and G and not Q, for M and A alike', async () => {
        const first = await messagesApi(m.session).affected(0);
        expect(first.status(), 'the list answers').toBe(200);
        expect(first.headers()['cache-control'], 'Cache-Control').toBe('no-store');
        expect(first.headers()['x-request-id'], 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
        const asM = await failedListTrackingNumbers(m.session);
        const asA = await failedListTrackingNumbers(a.session);
        expect(asA, 'Admin and Moderator list the same Orders').toEqual(asM);
        expect(asM.includes(p.trackingNumber), 'P is listed').toBe(true);
        expect(asM.includes(g.trackingNumber), 'G is listed').toBe(true);
        expect(asM.includes(q.trackingNumber), 'Q is not listed').toBe(false);
      });

      await test.step('the reads changed no table, no delivery row and no row count', async () => {
        expect(tableFingerprints(readOnlyExclusions), 'no table changed').toEqual(before);
        expect([p, q, g].map((order) => deliveryRowFingerprint(order.trackingNumber)), 'no delivery row changed')
          .toEqual(fingerprints);
        expect([p, q, g].map((order) => notificationRowCounts(order.trackingNumber)), 'no outbox or delivery row added')
          .toEqual(counts);
      });
    });
});

test.describe('API-52-02 denied paths without leaks', () => {
  test('API-52-02 anonymous, Customer, DeliveryPerson, unknown ids, bad queries and a signed-out token are refused',
    t5('@security', '@cross-03-52', '@cross-08-52'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const { k, m, p } = await messageOrders({ actors, api, playwright }, 'Message denials');
      const owner = await ApiSession.signIn(k);
      const delivery = await deliveryPerson(api);
      const path = customerMessagesPath(p.orderId);
      expect((await m.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);

      await test.step('positive control: M reads P', async () => {
        await expectMessageResponse(await messagesApi(m.session).messages(p.orderId));
        expect((await messagesApi(m.session).affected(0)).status(), 'M reads the list').toBe(200);
      });

      await test.step('anonymous 401; the owning Customer and a DeliveryPerson 403, on the read and the list', async () => {
        await expectStaffError(await api.get(`${apiUrl}${path}`), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await api.get(`${apiUrl}${staffOrderRoutes.queue}${failedListQuery()}`), 401, 'AUTHENTICATION_REQUIRED');
        for (const actor of [owner, delivery.session]) {
          await expectStaffError(await messagesApi(actor).messages(p.orderId), 403, 'ACCESS_DENIED');
          await expectStaffError(await messagesApi(actor).affected(0), 403, 'ACCESS_DENIED');
        }
      });

      await test.step('an unknown id and a malformed id answer the same 404', async () => {
        const unknown = await messagesApi(m.session).messages(randomUUID());
        const malformed = await messagesApi(m.session).messages('not-an-order-id');
        await expectStaffError(unknown, 404, 'NOT_FOUND');
        await expectStaffError(malformed, 404, 'NOT_FOUND');
        const [one, two] = [await unknown.json() as Record<string, unknown>, await malformed.json() as Record<string, unknown>];
        expect({ code: one.code, message: one.message }, 'the same code and message').toEqual({ code: two.code, message: two.message });
      });

      await test.step('the list refuses messages with status or review, a repeat and any other value: 400', async () => {
        for (const query of ['?messages=FAILED&status=PLACED', '?messages=FAILED&review=PENDING', '?messages=FAILED&messages=FAILED',
          '?messages=SENT', '?messages=failed', '?messages=']) {
          await expectStaffError(await messagesApi(m.session).raw('GET', `${staffOrderRoutes.queue}${query}`), 400, 'INVALID_REQUEST');
        }
      });

      await test.step('a signed-out token is refused while still inside its lifetime', async () => {
        const signedOut = await apiStaff(api, 'MODERATOR');
        const token = signedOut.session.accessToken;
        const csrf = await signedOut.session.call('GET', '/api/auth/csrf', { token: null });
        const { csrfToken } = await csrf.json() as { csrfToken: string };
        expect((await signedOut.session.call('POST', '/api/auth/logout', { token: null, headers: { 'X-XSRF-TOKEN': csrfToken } }))
          .status(), 'the Moderator signs out').toBe(204);
        await expectStaffError(await signedOut.session.call('GET', path, { token }), 401, 'AUTHENTICATION_REQUIRED');
        await expectStaffError(await signedOut.session.call('GET', `${staffOrderRoutes.queue}${failedListQuery()}`, { token }), 401,
          'AUTHENTICATION_REQUIRED');
      });
    });
});

test.describe('API-52-03 no mutation and no payload', () => {
  test('API-52-03 write methods and replay-shaped paths are refused and the answers hold no message text',
    t5('@security'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const { k, m, a, p, q } = await messageOrders({ actors, api, playwright }, 'Message mutation');
      expect((await m.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      expect((await a.session.refresh()).status(), 'the Admin token is fresh').toBe(200);
      const json = { 'Content-Type': 'application/json' };
      const before = tableFingerprints(readOnlyExclusions);
      const fingerprint = deliveryRowFingerprint(p.trackingNumber);
      const counts = notificationRowCounts(p.trackingNumber);
      const order = storedOrderOf(p.trackingNumber);
      const version = orderVersion(p.trackingNumber);

      await test.step('positive control: M reads P, so the paths below exist for a reader', async () => {
        await expectMessageResponse(await messagesApi(m.session).messages(p.orderId));
      });

      await test.step('PUT, POST, PATCH and DELETE on the read and POST on replay-shaped paths are refused for Moderator and Admin', async () => {
        for (const actor of [m, a]) {
          const attempts = [
            ...(['PUT', 'POST', 'PATCH', 'DELETE'] as const).map((method) => [method, customerMessagesPath(p.orderId)] as const),
            ...replayPaths(p.orderId).map((path) => ['POST', path] as const),
          ];
          for (const [method, path] of attempts) {
            const response = await messagesApi(actor.session).raw(method, path, JSON.stringify({}), json);
            expect([403, 404, 405].includes(response.status()), `${method} on a mutation or replay path is refused`).toBe(true);
          }
        }
      });

      await test.step('nothing changed: tables, the Order, its delivery rows and the row counts', async () => {
        expect(tableFingerprints(readOnlyExclusions), 'no table changed').toEqual(before);
        expect(deliveryRowFingerprint(p.trackingNumber), 'no delivery row changed').toEqual(fingerprint);
        expect(notificationRowCounts(p.trackingNumber), 'no outbox or delivery row added').toEqual(counts);
        expect(storedOrderOf(p.trackingNumber), 'the Order is unchanged').toEqual(order as StoredOrder);
        expect(orderVersion(p.trackingNumber), 'the version is unchanged').toBe(version);
      });

      await test.step('no message text, subject, recipient or dedupe key reaches any read', async () => {
        const directory = process.env[testNotificationCaptureVariable]!;
        const ours = capturedMessages(directory).filter((file) => file.text.includes(p.trackingNumber)
          || file.text.includes(q.trackingNumber)).map(parseCapturedMessage);
        expect(ours.length, 'positive control: the capture files of P and Q exist').toBeGreaterThanOrEqual(3);
        const secrets = [...forbiddenMessageText(ours, { withSmsRecipients: true }), ...encodedForms(k.email), k.password];
        for (const response of [await messagesApi(m.session).messages(p.orderId), await messagesApi(m.session).messages(q.orderId),
          await messagesApi(a.session).affected(0)]) {
          expect(holdsAny(await response.text(), secrets), 'no captured value in the answer').toBe(false);
        }
      });
    });
});

test.describe('API-52-04 acknowledge on the built artifact', () => {
  test('API-52-04 a Bearer-only follow-up records who and when once, refuses the wrong actors and bad bodies, and changes no delivery',
    t5('@security'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const { k, m, a, p, g } = await messageOrders({ actors, api, playwright }, 'Message follow-up');
      const owner = await ApiSession.signIn(k);
      expect((await m.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      const failed: MessageTriple = { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 };
      const fingerprint = deliveryRowFingerprint(p.trackingNumber);
      const counts = notificationRowCounts(p.trackingNumber);
      const version = orderVersion(p.trackingNumber);
      const order = storedOrderOf(p.trackingNumber);
      const json = { 'Content-Type': 'application/json' };
      let first: { by: string | null; at: string } | null = null;

      await test.step('positive control: P is listed before the follow-up', async () => {
        expect((await failedListTrackingNumbers(m.session)).includes(p.trackingNumber), 'P is listed').toBe(true);
      });

      await test.step('the Customer K is refused (403) on their own Order P while it is still open; nothing is recorded', async () => {
        await expectStaffError(await messagesApi(owner).followUp(p.orderId, [failed]), 403, 'ACCESS_DENIED');
        const marked = deliveryRowFingerprint(p.trackingNumber, { withFollowUp: true })
          .filter((row) => row.followedUpAt !== null && row.followedUpAt !== undefined);
        expect(marked, 'K\'s refusal recorded nothing on P').toEqual([]);
        expect((await failedListTrackingNumbers(m.session)).includes(p.trackingNumber), 'P is still listed').toBe(true);
      });

      await test.step('M posts the failed triple, Bearer only: 200 with the refreshed body, who and when set, P leaves the list', async () => {
        const answer = await messagesApi(m.session).followUp(p.orderId, [failed]);
        const body = await expectMessageResponse(answer, [
          { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1, status: 'FAILED', reason: 'REFUSED',
            followedUp: { by: m.user.username } },
          { event: 'ORDER_PLACED', channel: 'EMAIL', occurrence: 1, status: 'SENT', reason: null, followedUp: 'none' },
        ]);
        first = body.items.find((item) => item.channel === 'SMS')!.followedUp;
        expect(Date.now() - Date.parse(first!.at), 'the follow-up time is recent').toBeLessThan(5 * 60_000);
        expect((await failedListTrackingNumbers(m.session)).includes(p.trackingNumber), 'P left the list').toBe(false);
      });

      await test.step('a repeat is a 200 no-op that keeps the first who and when; A\'s read agrees', async () => {
        const again = await expectMessageResponse(await messagesApi(m.session).followUp(p.orderId, [failed]));
        expect(again.items.find((item) => item.channel === 'SMS')!.followedUp, 'the same who and when').toEqual(first);
        const asAdmin = await acknowledge(a.session, p.orderId, [failed]);
        const byAdmin = await expectMessageResponse(asAdmin);
        expect(byAdmin.items.find((item) => item.channel === 'SMS')!.followedUp, 'the Admin does not overwrite it').toEqual(first);
      });

      await test.step('anonymous 401 on G; the refusal records nothing', async () => {
        await expectStaffError(await api.post(`${apiUrl}${followUpPath(g.orderId)}`,
          { headers: json, data: JSON.stringify({ messages: [failed] }) }), 401, 'AUTHENTICATION_REQUIRED');
        const read = await expectMessageResponse(await messagesApi(m.session).messages(g.orderId));
        expect(read.items.every((item) => item.followedUp === null), 'G has no follow-up record').toBe(true);
      });

      await test.step('invalid bodies are 400 (empty, duplicate, unknown key, unknown channel, missing or bad occurrence, wrong types); text/plain is 415', async () => {
        const bodies = [
          { messages: [] }, { messages: [failed, failed] }, { messages: [failed], extra: 1 },
          { messages: [{ ...failed, channel: 'PUSH' }] }, { messages: [{ ...failed, extra: 1 }] },
          { messages: [{ event: 1, channel: 'SMS', occurrence: 1 }] },
          { messages: [{ event: 'ORDER_PLACED', channel: 'SMS' }] }, { messages: [{ ...failed, occurrence: 0 }] },
          { messages: [{ ...failed, occurrence: '1' }] },
          { messages: 'ORDER_PLACED' }, { messages: [{ event: 'ORDER_PLACED' }] }, {}, [],
        ];
        for (const body of bodies) {
          await expectStaffError(await messagesApi(m.session).raw('POST', followUpPath(g.orderId), JSON.stringify(body), json), 400,
            'INVALID_REQUEST');
        }
        await expectStaffError(await messagesApi(m.session).raw('POST', followUpPath(g.orderId), JSON.stringify({ messages: [failed] }),
          { 'Content-Type': 'text/plain' }), 415, 'INVALID_REQUEST', false);
        await expectStaffError(await messagesApi(m.session).followUp(randomUUID(), [failed]), 404, 'NOT_FOUND');
        const read = await expectMessageResponse(await messagesApi(m.session).messages(g.orderId));
        expect(read.items.every((item) => item.followedUp === null), 'no refusal recorded anything').toBe(true);
      });

      await test.step('no delivery changed: state, attempts, schedule and counts; the Order and its version are the same', async () => {
        expect(deliveryRowFingerprint(p.trackingNumber), 'only the follow-up columns may differ').toEqual(fingerprint);
        const withFollowUp = deliveryRowFingerprint(p.trackingNumber, { withFollowUp: true });
        const marked = withFollowUp.filter((row) => row.followedUpAt !== null && row.followedUpAt !== undefined);
        expect(marked.map((row) => `${row.eventType}/${row.channel}`), 'exactly the SMS row carries the record')
          .toEqual(['ORDER_PLACED/SMS']);
        expect(notificationRowCounts(p.trackingNumber), 'no outbox or delivery row added').toEqual(counts);
        expect(orderVersion(p.trackingNumber), 'the version is unchanged').toBe(version);
        expect(storedOrderOf(p.trackingNumber), 'the Order is unchanged').toEqual(order as StoredOrder);
      });
    });
});

/**
 * `count` distinct, valid triples starting with `first`: the known event types, both channels and occurrences from
 * 200 down, so every one parses; those the Order does not hold are skipped by the server. Pure.
 */
function distinctTriples(first: MessageTriple, count: number): MessageTriple[] {
  const triples: MessageTriple[] = [first];
  for (let occurrence = 200; triples.length < count; occurrence -= 1) {
    for (const event of messageEvents) {
      for (const channel of ['EMAIL', 'SMS'] as const) {
        const triple = { event, channel, occurrence };
        if (triples.length < count && !(event === first.event && channel === first.channel && occurrence === first.occurrence)) {
          triples.push(triple);
        }
      }
    }
  }
  return triples;
}

test.describe('API-52-05 follow-up bounds on the built artifact', () => {
  test('API-52-05 201 triples are refused with nothing written, 200 are accepted inside 16 KiB, a 17 KiB body is refused',
    t5('@security', '@cross-41-52'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const { m, g } = await messageOrders({ actors, api, playwright }, 'Message bounds');
      expect((await m.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
      const open: MessageTriple = { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 };
      const json = { 'Content-Type': 'application/json' };
      const stillOpen = async (what: string) => {
        const read = await expectMessageResponse(await messagesApi(m.session).messages(g.orderId), [
          { ...open, status: 'UNCERTAIN', reason: null, followedUp: 'none' },
        ]);
        expect(read.items[0].followedUp, what).toBeNull();
      };

      await test.step('positive control: G holds one open item and is listed', async () => {
        await stillOpen('G is open before any post');
        expect((await failedListTrackingNumbers(m.session)).includes(g.trackingNumber), 'G is listed').toBe(true);
      });

      await test.step('201 distinct valid triples, the open one first: 400, and nothing is written', async () => {
        const triples = distinctTriples(open, maxFollowUpMessages + 1);
        expect(new Set(triples.map((triple) => `${triple.event}/${triple.channel}#${triple.occurrence}`)).size, 'distinct')
          .toBe(201);
        await expectStaffError(await messagesApi(m.session).followUp(g.orderId, triples), 400, 'INVALID_REQUEST');
        await stillOpen('the refused post recorded nothing');
        expect((await failedListTrackingNumbers(m.session)).includes(g.trackingNumber), 'G is still listed').toBe(true);
      });

      await test.step('200 distinct valid triples: 200 inside 16 KiB, the open one acknowledged, the absent ones skipped', async () => {
        const triples = distinctTriples(open, maxFollowUpMessages);
        const size = Buffer.byteLength(followUpBody(triples), 'utf8');
        testInfo.annotations.push({ type: 'API-52-05 follow-up body bytes (200 triples)', description: String(size) });
        expect(size, 'the largest accepted body fits the shared limit').toBeLessThanOrEqual(followUpBodyLimitBytes);
        const body = await expectMessageResponse(await messagesApi(m.session).followUp(g.orderId, triples), [
          { ...open, status: 'UNCERTAIN', reason: null, followedUp: { by: m.user.username } },
        ]);
        expect(body.totalItems, 'no absent triple created an item').toBe(1);
        expect((await failedListTrackingNumbers(m.session)).includes(g.trackingNumber), 'G left the list').toBe(false);
      });

      await test.step('a valid body whitespace-padded to 17 KiB: 400 INVALID_REQUEST with the bounded body', async () => {
        const valid = followUpBody([open]);
        const padded = `${valid.slice(0, -1)}${' '.repeat(17 * 1024 - valid.length)}}`;
        expect(Buffer.byteLength(padded, 'utf8'), 'the padded body is 17 KiB').toBe(17 * 1024);
        expect(JSON.parse(padded), 'the padded body is still valid JSON').toEqual(JSON.parse(valid));
        await expectStaffError(await messagesApi(m.session).raw('POST', followUpPath(g.orderId), padded, json), 400,
          'INVALID_REQUEST');
      });
    });
});
