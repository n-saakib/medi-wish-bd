import { randomBytes, randomInt } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadWorkQueues, projectWorkQueues } from '../src/lib/workQueues';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { ApiSession } from './browser/apiSession';
import {
  expectParity, expectWorkQueues, workQueuesApi, workQueuesKeyOrder, workQueuesRoute, type WorkQueuesBody,
} from './browser/dashboardSupport';
import { readOnlyExclusions } from './browser/reportsSupport';
import type { Customer } from './browser/support';
import { grantRole, tableFingerprints, testSchemaVariable } from './browser/testApi';
import contract from './fixtures/workQueuesContract.json';

// Ticket 48 at the real API in plain Node. N-48-01 (Sanity failure path): the work-queue route refuses a caller without a
// Bearer token with the bounded 401 and a fresh Customer with the bounded 403; under the harness a fresh Moderator reads
// the route (200, accepted by `projectWorkQueues`), `?period=TODAY` is the bounded 400 `INVALID_REQUEST` and a
// DeliveryPerson is the 403. N-48-02 reads the packaged contract through `loadWorkQueues` (the same-story consumer), checks it
// against the fixture and proves the reads write nothing; it runs in a quiet window because about 35 files share one jar and one
// schema. N-48-03 is the refusal matrix on the jar. Staff users exist only through the harness's operator SQL (`grantRole`), so
// those cases are skipped without it. Access tokens live 10 s and Node fetch keeps no refresh cookie, so each phase signs in
// afresh. Written test-first on 2026-12-19: until the route exists every GET is refused as 401.

const route = workQueuesRoute;
const inHarness = Boolean(process.env[testSchemaVariable]);
const maxWindows = 5;

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

function syntheticUser(prefix: string): Customer {
  const username = `${prefix}.${randomBytes(4).toString('hex')}`;
  return { username, mobile: `018${randomInt(10_000_000, 100_000_000)}`, email: `${username}@example.test`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

/** A fresh Customer, or the same User with `role` given through operator SQL. */
async function freshUser(prefix: string, role?: 'ADMIN' | 'MODERATOR' | 'DELIVERY_PERSON'): Promise<Customer> {
  const user = syntheticUser(prefix);
  await registerUser(user, { baseUrl: apiBase() });
  if (role) grantRole(user.username, role);
  return user;
}

/** A fresh access token per phase. */
async function accessToken(user: Customer): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

/** A signed-in session client (for `loadWorkQueues`), fresh for one short phase. */
async function signedIn(user: Customer) {
  const session = createSessionClient({ baseUrl: apiBase() });
  await session.signIn(user.username, user.password);
  return session;
}

type Answer = { status: number; cacheControl: string; requestId: string | null; text: string; body: Record<string, unknown> };

async function send(path: string, token: string | null,
  init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; headers?: Record<string, string> } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...init.headers };
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(new URL(path, apiBase()), { method: init.method ?? 'GET', headers });
  const text = await response.text();
  return { status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), text, body: text === '' ? {} : JSON.parse(text) as Record<string, unknown> };
}

/** `query` is appended as given after a question mark, so '' sends no query and '?' sends an empty one. */
const read = (query: string | null, token: string | null) => send(query === null ? route : `${route}?${query}`, token);

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

/** A CSRF token and the cookies that go with it, as a browser holds them (double-submit). */
async function csrf(): Promise<{ token: string; cookie: string }> {
  const response = await fetch(new URL('/api/auth/csrf', apiBase()));
  expect(response.status).toBe(200);
  const { csrfToken } = await response.json() as { csrfToken: string };
  const cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');
  return { token: csrfToken, cookie };
}

/** The answer of an accepted read: 200, `no-store`, a request id and the strict shape, whatever the data. */
function expectAccepted(answer: Answer): WorkQueuesBody {
  expect(answer.status, 'the work-queue read is accepted').toBe(200);
  expect(answer.cacheControl, 'the work-queue answer is no-store').toContain('no-store');
  expect(answer.requestId, 'the work-queue answer is correlated').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(Object.keys(answer.body)).toEqual(workQueuesKeyOrder);
  const body = expectWorkQueues(answer.body);
  expect(projectWorkQueues(answer.body), 'the strict projection accepts the real body').toEqual(answer.body);
  return body;
}

/** The fixture's keys and value types, at every level the C2 example has. */
function expectFixtureShape(body: WorkQueuesBody): void {
  const example = contract.success.populated;
  expect(Object.keys(body)).toEqual(Object.keys(example));
  for (const key of Object.keys(example) as (keyof typeof example)[]) {
    expect(typeof body[key], `${key} has the fixture's type`).toBe(typeof example[key]);
  }
  expect(body.agingBoundaryHours).toHaveLength(example.agingBoundaryHours.length);
  for (const [index, entry] of body.queues.entries()) {
    expect(Object.keys(entry), `queue ${index}`).toEqual(Object.keys(example.queues[index]));
    expect(entry.queue).toBe(example.queues[index].queue);
    expect(typeof entry.count).toBe('number');
    expect(entry.oldestSince === null || typeof entry.oldestSince === 'string').toBe(true);
  }
  expect(Object.keys(body.deliveryLoad)).toEqual(Object.keys(example.deliveryLoad));
  for (const person of body.deliveryLoad.people) expect(Object.keys(person)).toEqual(Object.keys(example.deliveryLoad.people[0]));
}

const withoutAsOf = (body: WorkQueuesBody) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'asOf'));

/**
 * Runs `window` up to five times. A window is quiet when `quiet` says nothing moved the counted tables while it ran; the
 * assertions that need a quiet state are made by `window` only on the attempt that is accepted. No quiet window is an
 * environment block, recorded with the number of attempts, never a pass.
 */
async function inQuietWindow<T>(label: string, window: () => Promise<{ quiet: boolean; result: T }>): Promise<T> {
  for (let attempt = 1; attempt <= maxWindows; attempt += 1) {
    const { quiet, result } = await window();
    if (quiet) return result;
    await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
  }
  throw new Error(`ENVIRONMENT BLOCK: ${label} found no quiet window in ${maxWindows} attempts (other test files kept writing)`);
}

it('N-48-01 the work-queue route refuses a caller without a Bearer token with the bounded 401 and a fresh Customer with the 403', async () => {
  expectEnvelope(await read(null, null), 401, 'AUTHENTICATION_REQUIRED');
  expectEnvelope(await read('period=TODAY', null), 401, 'AUTHENTICATION_REQUIRED');
  const customer = await freshUser('wqcust');
  expectEnvelope(await read(null, await accessToken(customer)), 403, 'ACCESS_DENIED');
}, 120_000);

it.skipIf(!inHarness)('N-48-01 a Moderator reads the work queues; a query is the bounded 400; a DeliveryPerson is the 403', async () => {
  const moderator = await freshUser('wqmod', 'MODERATOR');
  const delivery = await freshUser('wqdp', 'DELIVERY_PERSON');
  const token = await accessToken(moderator);
  const accepted = await read(null, token);
  expectAccepted(accepted);
  expectEnvelope(await read('period=TODAY', token), 400, 'INVALID_REQUEST');
  expectEnvelope(await read(null, await accessToken(delivery)), 403, 'ACCESS_DENIED');
  expectEnvelope(await read('period=TODAY', await accessToken(delivery)), 403, 'ACCESS_DENIED');
}, 120_000);

it.skipIf(!inHarness)('N-48-02 the packaged contract: both roles are accepted by loadWorkQueues, the fixture shape and the lists, and the reads write nothing',
  async () => {
    const moderator = await freshUser('wqmod', 'MODERATOR');
    const admin = await freshUser('wqadm', 'ADMIN');
    const moderatorApi = await ApiSession.signIn(moderator);
    const adminApi = await ApiSession.signIn(admin);
    try {
      // The same-story consumer accepts both roles' real bodies (the shape and the envelope checks need no quiet state).
      for (const staff of [moderator, admin]) {
        const loaded = await loadWorkQueues(await signedIn(staff));
        expectWorkQueues(loaded);
        expectFixtureShape(loaded);
        expect(loaded.agingBoundaryHours, 'the packaged boundaries').toEqual(contract.success.populated.agingBoundaryHours);
      }

      const accepted = await inQuietWindow('N-48-02', async () => {
        const f0 = tableFingerprints(readOnlyExclusions);
        const m1 = await workQueuesApi(moderatorApi).read();
        // Parity may disagree while another file writes; whether it counts is decided by the window below.
        let parity: unknown = null;
        await expectParity(moderatorApi, m1).catch((error: unknown) => { parity = error; });
        const a = await workQueuesApi(adminApi).read();
        const m2 = await workQueuesApi(moderatorApi).read();
        const f1 = tableFingerprints(readOnlyExclusions);
        const quiet = JSON.stringify(withoutAsOf(m1)) === JSON.stringify(withoutAsOf(m2))
          && JSON.stringify(f0) === JSON.stringify(f1);
        return { quiet, result: { m1, a, parity, f0, f1 } };
      });

      expect(accepted.parity, 'every count equals the list total of its queue').toBeNull();
      expect(withoutAsOf(accepted.a), 'an Admin reads the same figures as a Moderator').toEqual(withoutAsOf(accepted.m1));
      expect(Date.parse(accepted.a.asOf) >= Date.parse(accepted.m1.asOf), 'asOf moves forward').toBe(true);
      expect(accepted.f1, 'the reads changed no table').toEqual(accepted.f0);
      expectFixtureShape(accepted.m1);
    } finally {
      await moderatorApi.dispose();
      await adminApi.dispose();
    }
  }, 240_000);

it('N-48-03 refused callers, methods and paths are bounded, whatever the query', async () => {
  // Harness-free half: anonymous callers are 401 whatever the query, and a write method is 403 without CSRF, 401 with it.
  for (const query of [null, 'tab=REVIEW', 'period=TODAY', '', 'a=1&a=2']) {
    expectEnvelope(await read(query, null), 401, 'AUTHENTICATION_REQUIRED');
  }
  for (const path of ['/api/staff/work-queue', `${route}/`, `${route}/x`]) {
    expectEnvelope(await send(path, null), 401, 'AUTHENTICATION_REQUIRED');
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    expectEnvelope(await send(route, null, { method }), 403, 'ACCESS_DENIED');
    const { token, cookie } = await csrf();
    expectEnvelope(await send(route, null, { method, headers: { 'X-XSRF-TOKEN': token, Cookie: cookie } }), 401,
      'AUTHENTICATION_REQUIRED');
  }
  const customer = await freshUser('wqcust');
  expectEnvelope(await read('tab=REVIEW', await accessToken(customer)), 403, 'ACCESS_DENIED');
}, 120_000);

it.skipIf(!inHarness)('N-48-03 the refusal matrix: every query is the bounded 400, other roles, methods and paths are refused; nothing written',
  async () => {
    const moderator = await freshUser('wqmod', 'MODERATOR');
    const admin = await freshUser('wqadm', 'ADMIN');
    const delivery = await freshUser('wqdp', 'DELIVERY_PERSON');

    const refused: [string, string][] = [
      ['a tab', 'tab=REVIEW'],
      ['a period', 'period=TODAY'],
      ['a date range', 'from=2026-12-01&to=2026-12-19'],
      ['a page', 'page=0'],
      ['a size', 'size=1'],
      ['a repeated key', 'tab=REVIEW&tab=PLACED'],
      ['the same key twice', 'a=1&a=1'],
      ['an empty value', 'period='],
      ['an unknown key', 'trackingNumber=MW-7K3Q-92XD'],
      ['an empty query after the question mark', ''],
    ];

    /** Every refusal, each group signed in right before its requests (an expired token would pass the 401s vacuously). */
    async function refusals(): Promise<void> {
      let token = await accessToken(moderator);
      for (const [name, query] of refused) {
        const answer = await read(query, token);
        expect(answer.status, `${name} is refused`).toBe(400);
        expectEnvelope(answer, 400, 'INVALID_REQUEST');
      }
      // Other roles are refused before the query is read.
      const deliveryToken = await accessToken(delivery);
      expectEnvelope(await read(null, deliveryToken), 403, 'ACCESS_DENIED');
      expectEnvelope(await read('tab=REVIEW', deliveryToken), 403, 'ACCESS_DENIED');
      // Write methods answer as the framework does: 403 without CSRF, 401 with it, for a Moderator and an Admin alike.
      for (const staff of [moderator, admin]) {
        let bearer = await accessToken(staff);
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
          expectEnvelope(await send(route, bearer, { method }), 403, 'ACCESS_DENIED');
          const { token: csrfValue, cookie } = await csrf();
          expectEnvelope(await send(route, bearer, { method, headers: { 'X-XSRF-TOKEN': csrfValue, Cookie: cookie } }), 401,
            'AUTHENTICATION_REQUIRED');
        }
        // Other path shapes stay denied for a GET, even for an Admin.
        bearer = await accessToken(staff);
        for (const path of ['/api/staff/work-queue', `${route}/`, `${route}/x`]) {
          expectEnvelope(await send(path, bearer), 401, 'AUTHENTICATION_REQUIRED');
        }
      }
      token = await accessToken(moderator);
      expectAccepted(await read(null, token));
    }

    // The refusals repeat unchanged in every window; only the fingerprints decide whether a window is quiet. A window where the
    // tables moved is checked against a control bracket (one accepted read, no refusals) taken straight after it.
    let moved = 0;
    const result = await inQuietWindow('N-48-03', async () => {
      const f0 = tableFingerprints(readOnlyExclusions);
      await refusals();
      const f1 = tableFingerprints(readOnlyExclusions);
      if (JSON.stringify(f0) === JSON.stringify(f1)) return { quiet: true, result: { f0, f1 } };
      moved += 1;
      return { quiet: false, result: { f0, f1 } };
    }).catch(async (error: unknown) => {
      if (moved === maxWindows) {
        const c0 = tableFingerprints(readOnlyExclusions);
        expectAccepted(await read(null, await accessToken(moderator)));
        const c1 = tableFingerprints(readOnlyExclusions);
        expect(c1, 'the refusals moved the tables in every window and a plain read did not: the refusals wrote').toEqual(c0);
      }
      throw error;
    });
    expect(result.f1, 'the refusals changed no table').toEqual(result.f0);
  }, 420_000);

it('N-48-03 a refused load is the bounded ApiError, not a figure', async () => {
  const customer = await freshUser('wqcust');
  const session = await signedIn(customer);
  await expect(loadWorkQueues(session)).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
}, 120_000);
