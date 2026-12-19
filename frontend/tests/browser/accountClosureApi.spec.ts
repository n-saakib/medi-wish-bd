import { randomUUID } from 'node:crypto';
import {
  activeSessionCount, auditCount, closingFixture, closureApi, closureBodyLimit, closureFingerprint, closureRoutes,
  closureState, currentPasswordMaxLength, expectClosureError, expectClosureView, expectFingerprint, microInstant,
  expectNoStoreCorrelated, requestedClosure, signOutSession,
} from './accountClosureSupport';
import { ApiSession, apiCustomer, apiStaff } from './apiSession';
import { addressesPath, addressKeys, syntheticAddress } from './addressSupport';
import { expect } from './catalogSupport';
import { accountCartKeys, accountCartPaths, test } from './cartSupport';
import { cancelledOrder } from './cancellationSupport';
import { checkoutRoutes, checkoutTotal, syntheticRecipient } from './checkoutSupport';
import { deliveryPerson } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { orderHistoryRoutes } from './orderHistorySupport';
import { profileKeys, profilePath, syntheticFullName } from './profileSupport';
import { tableFingerprints } from './testApi';

/**
 * Ticket 46 T5 API specs (API-46-01 to 03): the closure contract (`POST` and `GET /api/user/me/closure`) against the
 * packaged jar and PostgreSQL. Chrome only: the browser engine is irrelevant to an API answer. No password, Tracking
 * Number, mobile or id is written to a title or message. Every refusal is paired in its test with an accepted command or
 * read, each `400` and `409` row has exactly one cause, and the R1 fingerprint (`closureFingerprint`) is read back
 * unchanged.
 *
 * Written test-first on 2026-12-16. Before the feature each test fails at its first positive control: the route answers
 * `404` and `users` has no `closure_requested_at`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t46', '@t46-T5', ...extra] });

/** Tables a read never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];
const json = { 'Content-Type': 'application/json' };

test.describe('API-46-01 closure shapes', () => {
  test('API-46-01 the progress and request answers carry the exact keys; reads change nothing and the closing views show the state',
    t5('@cross-11-46', '@cross-24-46'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      const closure = closureApi(f.session);
      const before = closureFingerprint(f.k.username);

      await test.step('E2: an ACTIVE Customer reads state ACTIVE, no request time and its open count; reads change no table', async () => {
        const tables = tableFingerprints(readOnlyExclusions);
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: f.openItems, requestedAt: null });
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: f.openItems, requestedAt: null });
        expect(tableFingerprints(readOnlyExclusions), 'the progress reads changed no table').toEqual(tables);
      });

      let requestedAt = '';
      await test.step('E1: the right password answers 200 CLOSURE_REQUESTED with the time the database holds', async () => {
        requestedAt = await requestedClosure(f);
      });

      await test.step('E2 now answers the same time and the same open count; two reads are identical', async () => {
        const tables = tableFingerprints(readOnlyExclusions);
        const first = await expectClosureView(await closure.progress(), {
          state: 'CLOSURE_REQUESTED', openItems: f.openItems, requestedAt,
        });
        const second = await expectClosureView(await closure.progress(), {
          state: 'CLOSURE_REQUESTED', openItems: f.openItems, requestedAt,
        });
        expect(second, 'the two reads are identical').toEqual(first);
        expect(closureState(f.k.username).closureRequestedAt, 'the stored time equals E1\'s answer')
          .toBe(microInstant(requestedAt));
        expect(tableFingerprints(readOnlyExclusions), 'the closing reads changed no table').toEqual(tables);
      });

      await test.step('a second request is 409 ACCOUNT_CLOSING (the password is not checked) and changes nothing', async () => {
        const stored = closureState(f.k.username);
        const audit = auditCount(f.k.username);
        await expectClosureError(await closure.request('Synthetic-wrong-1'), 409, 'ACCOUNT_CLOSING');
        expect(closureState(f.k.username), 'the stored state and time are unchanged').toEqual(stored);
        expect(auditCount(f.k.username), 'a refused request on a closing account is not counted').toEqual(audit);
        await expectClosureView(await closure.progress(), { state: 'CLOSURE_REQUESTED', openItems: f.openItems, requestedAt });
      });

      await test.step('the profile, the address book and the cart read as closing with their exact key sets', async () => {
        const reads = [
          ['profile', profilePath, profileKeys],
          ['address book', addressesPath, addressKeys],
          ['cart', accountCartPaths.cart, accountCartKeys],
        ] as const;
        for (const [what, path, keys] of reads) {
          const answer = await f.session.call('GET', path);
          expect(answer.status(), `the ${what} read`).toBe(200);
          expectNoStoreCorrelated(answer, `the ${what} read`);
          const body = await answer.json() as Record<string, unknown>;
          expect(Object.keys(body).sort(), `the ${what} keys`).toEqual(keys);
          expect(body.accountState, `the ${what} account state`).toBe('CLOSURE_REQUESTED');
        }
      });

      expectFingerprint(closureFingerprint(f.k.username), before, 'the request changed nothing but the account state and time (R1)');
    });
});

test.describe('API-46-02 denied and invalid requests', () => {
  test('API-46-02 an anonymous, signed-out, wrong-role, malformed or wrong-password request is refused with its own cause',
    t5('@security', '@cross-11-46'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const k = await apiCustomer(api);
      const closure = closureApi(k.session);
      const password = k.user.password;
      const untouched = () => expect(closureState(k.user.username), 'K is still ACTIVE with no request time')
        .toEqual({ accountState: 'ACTIVE', closureRequestedAt: null });

      await test.step('positive control: the Customer reads its progress (no open items)', async () => {
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: 0, requestedAt: null });
      });

      await test.step('no Bearer: 401 on both routes, and the check order puts authentication before the media type', async () => {
        await expectClosureError(await closure.request(password, null), 401, 'AUTHENTICATION_REQUIRED');
        await expectClosureError(await closure.progress(null), 401, 'AUTHENTICATION_REQUIRED');
        await expectClosureError(await closure.raw(JSON.stringify({ currentPassword: password }), 'text/plain', null), 401,
          'AUTHENTICATION_REQUIRED');
        untouched();
      });

      await test.step('a signed-out session\'s token is still inside its lifetime and is refused on both routes', async () => {
        const other = await ApiSession.signIn(k.user);
        const token = await signOutSession(other);
        await expectClosureError(await closure.request(password, token), 401, 'AUTHENTICATION_REQUIRED');
        await expectClosureError(await closure.progress(token), 401, 'AUTHENTICATION_REQUIRED');
        untouched();
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: 0, requestedAt: null });
        await other.dispose();
      });

      await test.step('an Admin, a Moderator and a DeliveryPerson are 403 on both routes; the Customer reads (positive control)', async () => {
        const roles = [await apiStaff(api, 'ADMIN'), await apiStaff(api, 'MODERATOR'), await deliveryPerson(api)];
        for (const actor of roles) {
          const staff = closureApi(actor.session);
          await expectClosureError(await staff.request(actor.user.password), 403, 'ACCESS_DENIED');
          await expectClosureError(await staff.progress(), 403, 'ACCESS_DENIED');
          expect(closureState(actor.user.username), 'a staff account is never changed').toEqual({
            accountState: 'ACTIVE', closureRequestedAt: null,
          });
          expect(auditCount(actor.user.username), 'a refused staff request is not audited').toEqual({});
        }
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: 0, requestedAt: null });
      });

      await test.step('text/plain is 415 and the body is not read', async () => {
        await expectClosureError(await closure.raw(JSON.stringify({ currentPassword: password }), 'text/plain'), 415, 'INVALID_REQUEST');
        untouched();
      });

      await test.step('a body over 16 KiB is 400 INVALID_REQUEST, even without a token', async () => {
        const big = JSON.stringify({ currentPassword: 'a'.repeat(closureBodyLimit) });
        expect(big.length, 'the body is over the limit').toBeGreaterThan(closureBodyLimit);
        await expectClosureError(await closure.raw(big, 'application/json', null), 400, 'INVALID_REQUEST');
        await expectClosureError(await closure.raw(big), 400, 'INVALID_REQUEST');
        untouched();
      });

      await test.step('each malformed body is 400 INVALID_REQUEST and is not counted as a wrong password', async () => {
        const audit = auditCount(k.user.username);
        const bodies: [string, string][] = [
          ['not JSON', '{'],
          ['not an object', '[]'],
          ['no key', '{}'],
          ['another key', JSON.stringify({ currentPassword: password, extra: 'x' })],
          ['the wrong key', JSON.stringify({ password })],
          ['not a string', JSON.stringify({ currentPassword: 12345 })],
          ['null', JSON.stringify({ currentPassword: null })],
          ['empty', JSON.stringify({ currentPassword: '' })],
          ['longer than 128 characters', JSON.stringify({ currentPassword: 'a'.repeat(currentPasswordMaxLength + 1) })],
        ];
        for (const [, body] of bodies) await expectClosureError(await closure.raw(body), 400, 'INVALID_REQUEST');
        expect(auditCount(k.user.username), 'a malformed body is not counted').toEqual(audit);
        untouched();
      });

      await test.step('a wrong password and a whitespace-only password are 400 CURRENT_PASSWORD_INVALID, counted once each', async () => {
        const audit = auditCount(k.user.username).CURRENT_PASSWORD_FAILED ?? 0;
        await expectClosureError(await closure.request('Synthetic-wrong-2'), 400, 'CURRENT_PASSWORD_INVALID');
        expect(auditCount(k.user.username).CURRENT_PASSWORD_FAILED ?? 0, 'one failed-password row').toBe(audit + 1);
        await expectClosureError(await closure.request('   '), 400, 'CURRENT_PASSWORD_INVALID');
        expect(auditCount(k.user.username).CURRENT_PASSWORD_FAILED ?? 0, 'one more failed-password row').toBe(audit + 2);
        untouched();
      });

      await test.step('other methods on the route are refused by the deny-all rule (403) or as no such method (405) and change nothing', async () => {
        const refusals: Record<number, string> = { 403: 'ACCESS_DENIED', 405: 'METHOD_NOT_ALLOWED' };
        for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
          const answer = await closure.raw(JSON.stringify({ currentPassword: password }), 'application/json', undefined, method);
          expect(Object.keys(refusals).map(Number), `${method} is refused before any handler runs`).toContain(answer.status());
          await expectClosureError(answer, answer.status(), refusals[answer.status()]);
        }
        untouched();
      });

      await test.step('the right password after all of that is 200: the refusals left the account ready', async () => {
        // Ticket 47: a request with nothing open completes the closure at once (46 A5/OQ6 superseded), so K gets one
        // Placed Order first and the request still ends in CLOSURE_REQUESTED; the closed answer is API-47-01.
        await plainOrder(api, k.user, await seedReviewProducts(await actors('admin'), 'Closure'));
        const sessions = activeSessionCount(k.user.username);
        await requestedClosure({ k: k.user, session: k.session, openItems: 1 });
        expect(activeSessionCount(k.user.username), 'no session was revoked').toBe(sessions);
      });

      await test.step('on a closing account the body is still checked first, and a wrong password is 409 and not counted', async () => {
        await expectClosureError(await closure.raw('[]'), 400, 'INVALID_REQUEST');
        const audit = auditCount(k.user.username);
        await expectClosureError(await closure.request('Synthetic-wrong-3'), 409, 'ACCOUNT_CLOSING');
        expect(auditCount(k.user.username), 'nothing was counted').toEqual(audit);
      });
    });
});

test.describe('API-46-03 what a closing account may not do', () => {
  test('API-46-03 a session older than the request is refused every restricted write with 409 and may still read and cancel',
    t5('@security', '@regression', '@cross-12-46', '@cross-23-46', '@cross-24-46', '@cross-25-46'),
    async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      // S2 signs in before the request: its session predates it, as a second device's would.
      const s2 = await ApiSession.signIn(f.k);
      const profileBody = async () => {
        const read = await (await s2.call('GET', profilePath)).json() as {
          fullName: string; email: string | null; mobile: string; dateOfBirth: string | null; version: number;
        };
        return { fullName: syntheticFullName(), email: read.email, mobile: read.mobile, dateOfBirth: read.dateOfBirth, version: read.version };
      };

      await test.step('positive controls before the request: S2 saves the profile, adds an address and sets a cart line', async () => {
        expect((await s2.call('PUT', profilePath, { data: JSON.stringify(await profileBody()), headers: json })).status(),
          'the profile save').toBe(200);
        expect((await s2.call('POST', addressesPath, { data: JSON.stringify(syntheticAddress()), headers: json })).status(),
          'the address create').toBe(201);
        expect((await s2.call('PUT', accountCartPaths.line(f.products.plain.id),
          { data: JSON.stringify({ quantity: 3 }), headers: json })).status(), 'the cart line write').toBe(200);
      });

      const before = closureFingerprint(f.k.username);
      const beforeCancel = closureFingerprint(f.k.username, [f.placed.trackingNumber]);
      await requestedClosure(f);

      await test.step('S2 reads: the Order history and the progress answer 200', async () => {
        expect((await s2.call('GET', orderHistoryRoutes.list)).status(), 'the Order history read').toBe(200);
        expect((await s2.call('GET', closureRoutes.api)).status(), 'the progress read').toBe(200);
      });

      await test.step('profile save: 409 ACCOUNT_CLOSING and the stored profile is unchanged', async () => {
        await expectClosureError(await s2.call('PUT', profilePath, { data: JSON.stringify(await profileBody()), headers: json }),
          409, 'ACCOUNT_CLOSING');
      });

      await test.step('address create: 409 ACCOUNT_CLOSING', async () => {
        await expectClosureError(await s2.call('POST', addressesPath, { data: JSON.stringify(syntheticAddress()), headers: json }),
          409, 'ACCOUNT_CLOSING');
      });

      await test.step('cart line write: 409 ACCOUNT_CLOSING and the saved cart is unchanged', async () => {
        await expectClosureError(await s2.call('PUT', accountCartPaths.line(f.products.plain.id),
          { data: JSON.stringify({ quantity: 4 }), headers: json }), 409, 'ACCOUNT_CLOSING');
      });

      await test.step('account placement: 409 ACCOUNT_CLOSING and no Order is created', async () => {
        const lines = [{ productId: f.products.plain.id, quantity: 1 }];
        await expectClosureError(await s2.call('POST', checkoutRoutes.accountOrders, {
          data: JSON.stringify({
            placementId: randomUUID(), paymentMethod: 'COD', lines, address: syntheticRecipient(),
            expectedTotal: checkoutTotal('19.00'),
          }),
          headers: json,
        }), 409, 'ACCOUNT_CLOSING');
      });

      expectFingerprint(closureFingerprint(f.k.username), before, 'the refused writes changed nothing (R1)');

      await test.step('the allowed call: K cancels the Placed Order and only that Order changes', async () => {
        await cancelledOrder(f.auth, f.placed);
        expectFingerprint(closureFingerprint(f.k.username, [f.placed.trackingNumber]), beforeCancel,
          'the cancellation changed only the cancelled Order');
        await expectClosureView(await closureApi(f.session).progress(), {
          state: 'CLOSURE_REQUESTED', openItems: f.openItems - 1,
        });
      });

      await test.step('sign-in still works and no session was revoked', async () => {
        const again = await ApiSession.signIn(f.k);
        expect((await again.call('GET', closureRoutes.api)).status(), 'a new session reads its progress').toBe(200);
        await again.dispose();
      });
    });
});
