import type { APIRequestContext, APIResponse } from '@playwright/test';
import { createCategory, expect, token } from './catalogSupport';
import { bodyLimitBytes, paddedJson, seedCartProduct, test } from './cartSupport';
import { orderIdOf, placeGuestOrderThroughApi, secretForms, storedOrders, syntheticRecipient } from './checkoutSupport';
import {
  accessCookie, expectOpened, expectSameRefusal, expectTrackedOrder, guestAccessCookieName, guestAccessCookiePath,
  guestAccessLifetimeSeconds, guestTokenAudience, guestTokenClaimKeys, guestTokenType, guestTrackingRoutes, setCookies,
  tokenPayload, trackingApi,
} from './guestTrackingSupport';
import { expectSame, holdsAny, orderSnapshot } from './orderHistorySupport';
import { expectNoStore } from './profileSupport';
import { word } from './searchSupport';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 30 T5 API spec (E2E-30-03): the guest-order routes of plan §4 against the real jar and PostgreSQL, over
 * request contexts (one context is one browser session). G gets 2 shape-valid lookups; the `400`, `415` and `403`
 * answers are not counted (A8). No Tracking Number, password, cookie value or Order id is printed: every comparison is a
 * boolean and every refusal goes through `expectSameRefusal`, which checks the status before the body.
 *
 * Written test-first on 2026-12-08. Before the feature the first lookup fails `expectOpened` (no route: not `204`).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t30', '@t30-T5', ...extra] });

test.describe('E2E-30-03 API contract', () => {
  test('E2E-30-03 API contract, normalization, bounds and read-only lookups', t5('@security'),
    async ({ actors, playwright }) => {
      test.setTimeout(180_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Contract ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} contract`, '23.00');
      const recipient = syntheticRecipient();
      const g = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], recipient);
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const contexts: APIRequestContext[] = [];
      const fresh = async () => {
        const http = await playwright.request.newContext({ baseURL: apiUrl });
        contexts.push(http);
        return http;
      };
      const secrets = [g.trackingNumber, ...secretForms(g.password)];
      const privateValues = [...secrets, recipient.recipientName, recipient.mobile, recipient.addressLine];
      const fingerprints = tableFingerprints(['outbox_events']);
      const snapshot = orderSnapshot([g.trackingNumber]);
      const http = await fresh();
      const api = trackingApi(http);
      const pair = { trackingNumber: g.trackingNumber, password: g.password };
      const refused = (responses: APIResponse[], status: number, code: string) =>
        expectSameRefusal(responses, { status, code }, privateValues);

      try {
        let cookieValue = '';
        await test.step('G\'s pair opens G: 204, one session cookie holding a signed Order-scoped token', async () => {
          const opened = await api.lookup(pair);
          await expectOpened(opened);
          expect((await setCookies(opened)).map((cookie) => cookie.name).filter((name) => name !== 'XSRF-TOKEN'),
            'no refresh-token or other session cookie is set').toEqual([guestAccessCookieName]);
          const cookie = await accessCookie(http);
          expect(cookie !== null, 'the context holds the access cookie').toBe(true);
          expect(cookie!.httpOnly, 'HttpOnly').toBe(true);
          expect(cookie!.sameSite, 'SameSite').toBe('Strict');
          expect(cookie!.path, 'path').toBe(guestAccessCookiePath);
          expect(cookie!.expires, 'a browser-session cookie').toBe(-1);
          cookieValue = cookie!.value;
          expect(holdsAny(cookieValue, privateValues), 'the cookie holds no Tracking Number, password or recipient').toBe(false);
          const payload = tokenPayload(cookieValue);
          expect(Object.keys(payload).sort(), 'the token claim keys').toEqual(guestTokenClaimKeys);
          expect([payload.aud].flat(), 'the audience').toEqual([guestTokenAudience]);
          expect(payload.typ, 'the token type').toBe(guestTokenType);
          expect(payload.sub === orderIdOf(g.trackingNumber), 'the subject is G\'s Order id').toBe(true);
          expect(Number(payload.exp) - Number(payload.iat), 'the access lifetime').toBe(guestAccessLifetimeSeconds);
          expect(holdsAny(JSON.stringify(payload), privateValues), 'no claim holds a credential or recipient value').toBe(false);
        });

        await test.step('GET current reads G (no-store, request id, exact keys) and stays the same on repeat', async () => {
          const first = await api.current();
          expect(first.status(), 'the read status').toBe(200);
          expectNoStore(first);
          expect(first.headers()['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
          const body = expectTrackedOrder(await first.json(), stored, { placedAt: g.placedAt });
          for (const repeat of [1, 2]) {
            const again = await api.current();
            expect(again.status(), `repeat ${repeat} status`).toBe(200);
            expectSame(await again.json(), body, `repeat ${repeat} reads the same Order`);
          }
        });

        await test.step('without the cookie, or with the cookie sent twice, GET current is 401 AUTHENTICATION_REQUIRED', async () => {
          await refused([await trackingApi(await fresh()).current()], 401, 'AUTHENTICATION_REQUIRED');
          const twice = await trackingApi(await fresh()).raw('GET', guestTrackingRoutes.current,
            { headers: { Cookie: `${guestAccessCookieName}=${cookieValue}; ${guestAccessCookieName}=${cookieValue}` } });
          await refused([twice], 401, 'AUTHENTICATION_REQUIRED');
        });

        await test.step('lower case with spaces and a password without hyphens also opens G (A6)', async () => {
          const other = trackingApi(await fresh());
          await expectOpened(await other.lookup({ trackingNumber: ` ${g.trackingNumber.toLowerCase()} `,
            password: g.password.toLowerCase().replace(/-/g, '') }));
          const read = await other.current();
          expect(read.status(), 'the normalized pair reads G').toBe(200);
          expectTrackedOrder(await read.json(), stored, { placedAt: g.placedAt });
        });

        await test.step('malformed, extra-key and non-ASCII bodies are 400 INVALID_REQUEST, echo nothing and set no cookie',
          async () => {
            const probe = await fresh();
            const bad = trackingApi(probe);
            const bodies: (Record<string, unknown> | string)[] = [
              { trackingNumber: g.trackingNumber }, { password: g.password },
              { trackingNumber: '', password: g.password }, { trackingNumber: g.trackingNumber, password: '' },
              ...['mobile', 'email', 'orderId', 'placementId', 'customerUserId'].map((key) => ({ ...pair, [key]: 'x' })),
              { trackingNumber: `${g.trackingNumber.slice(0, -1)}é`, password: g.password },
              { trackingNumber: g.trackingNumber, password: `${g.password.slice(0, -1)}é` },
              '{"trackingNumber":',
            ];
            for (const body of bodies) await refused([await bad.lookup(body)], 400, 'INVALID_REQUEST');
            await refused([await bad.lookup(paddedJson(pair, bodyLimitBytes + 1))], 400, 'INVALID_REQUEST');
            for (const contentType of ['text/plain', 'application/x-www-form-urlencoded']) {
              await refused([await bad.lookup(JSON.stringify(pair), { contentType })], 415, 'INVALID_REQUEST');
            }
            await refused([await bad.lookup(pair, { csrf: false })], 403, 'ACCESS_DENIED');
            const query = new URLSearchParams(pair).toString();
            const viaGet = await bad.raw('GET', `${guestTrackingRoutes.lookup}?${query}`);
            expect(viaGet.status() !== 200, 'a GET with the pair in the query is not accepted').toBe(true);
            expect(holdsAny(await viaGet.text(), privateValues), 'the GET answer holds no Order data').toBe(false);
            expect((await setCookies(viaGet)).some((cookie) => cookie.name === guestAccessCookieName), 'no cookie').toBe(false);
            expect(await accessCookie(probe) === null, 'no refused lookup opened access').toBe(true);
          });

        await test.step('ending access needs CSRF; DELETE current clears the cookie and the next read is 401', async () => {
          expect((await api.end({ csrf: false })).status(), 'DELETE without CSRF').toBe(403);
          expect((await api.current()).status(), 'access survives a refused DELETE').toBe(200);
          const ended = await api.end();
          expect(ended.status(), 'DELETE current').toBe(204);
          expectNoStore(ended);
          const cleared = (await setCookies(ended)).filter((cookie) => cookie.name === guestAccessCookieName);
          expect(cleared.length === 1 && cleared[0].attributes['max-age'] === '0', 'the cookie is cleared').toBe(true);
          expect(await accessCookie(http) === null, 'the context holds no access cookie').toBe(true);
          await refused([await api.current()], 401, 'AUTHENTICATION_REQUIRED');
        });

        await test.step('lookups are read-only: no table and no Order changed', () => {
          expectSame(tableFingerprints(['outbox_events']), fingerprints, 'no table changed (sessions, users, audit included)');
          expectSame(orderSnapshot([g.trackingNumber]), snapshot, 'G is unchanged');
        });
      } finally {
        for (const context of contexts) await context.dispose();
      }
    });
});
