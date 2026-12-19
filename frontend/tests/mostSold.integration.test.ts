import { randomBytes, randomInt } from 'node:crypto';
import { expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { ApiError } from '../src/lib/api';
import { loadStaffMostSold, projectStaffMostSold } from '../src/lib/mostSold';
import { createSessionClient } from '../src/lib/session';
import { createStorefrontClient, projectPublicMostSoldProducts } from '../src/lib/storefront';
import { registerUser } from '../src/lib/user';
import { checkPublicBody, checkStaffBody, expectParity, mostSoldRoutes, staffBodyKeys, staffRowKeys } from './browser/mostSoldSupport';
import { grantRole, testSchemaVariable } from './browser/testApi';
import contract from './fixtures/mostSoldContract.json';

// Ticket 49 at the real API in plain Node. E2E-49-30 (Sanity failure path): the staff route refuses a caller without a Bearer
// token with the bounded 401 and a fresh Customer with the bounded 403; under the harness the public read passes the strict
// client projection, a fresh Moderator reads the staff route (200) and the same route with a query string is the bounded 400
// `INVALID_REQUEST`. E2E-49-31 reads the packaged contract through the real loaders, checks the key sets against the fixture,
// the headers, and that the two reads agree element by element inside a quiet window (no run between two staff reads).
// Staff users exist only through the harness's operator SQL (`grantRole`), so those cases are skipped without it. Written
// test-first on 2026-12-19: until the routes exist every GET is refused.

const inHarness = Boolean(process.env[testSchemaVariable]);

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}
type SyntheticUser = ReturnType<typeof syntheticUser>;

/** A fresh Customer, or the same User with `role` given through operator SQL. */
async function freshUser(prefix: string, role?: 'ADMIN' | 'MODERATOR' | 'DELIVERY_PERSON'): Promise<SyntheticUser> {
  const user = syntheticUser(prefix);
  await registerUser(user, { baseUrl: apiBase() });
  if (role) grantRole(user.username, role);
  return user;
}

/** A fresh access token per phase (access tokens live 10 s and Node fetch keeps no refresh cookie). */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

/** A signed-in session client (for `loadStaffMostSold`), fresh for one short phase. */
async function signedIn(user: SyntheticUser) {
  const session = createSessionClient({ baseUrl: apiBase() });
  await session.signIn(user.username, user.password);
  return session;
}

type Answer = { status: number; cacheControl: string; requestId: string | null; text: string; body: Record<string, unknown> };

async function send(path: string, token: string | null): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(new URL(path, apiBase()), { headers });
  const text = await response.text();
  return { status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), text, body: text === '' ? {} : JSON.parse(text) as Record<string, unknown> };
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

it('E2E-49-30 the staff route refuses a caller without a Bearer token with the bounded 401 and a fresh Customer with the 403',
  async () => {
    expectEnvelope(await send(mostSoldRoutes.staff, null), 401, 'AUTHENTICATION_REQUIRED');
    const customer = await freshUser('mscust');
    expectEnvelope(await send(mostSoldRoutes.staff, await accessToken(customer)), 403, 'ACCESS_DENIED');
    await expect(loadStaffMostSold(await signedIn(customer))).rejects.toEqual(new ApiError('ACCESS_DENIED', 403));
  }, 120_000);

it.skipIf(!inHarness)('E2E-49-30 under the harness: the public read passes the client projection, a Moderator reads 200 and a query string is the bounded 400',
  async () => {
    const publicAnswer = await send(mostSoldRoutes.public, null);
    expect(publicAnswer.status).toBe(200);
    expect(publicAnswer.cacheControl).toBe('no-store');
    expect(projectPublicMostSoldProducts(publicAnswer.body)).toEqual(publicAnswer.body.items);
    const withQuery = await send(`${mostSoldRoutes.public}?x=1`, null);
    expect(withQuery.status, 'the public read ignores the query string').toBe(200);
    expect(withQuery.body).toEqual(publicAnswer.body);

    const moderator = await freshUser('msmod', 'MODERATOR');
    const delivery = await freshUser('msdp', 'DELIVERY_PERSON');
    const token = await accessToken(moderator);
    const staffAnswer = await send(mostSoldRoutes.staff, token);
    expect(staffAnswer.status).toBe(200);
    expect(staffAnswer.cacheControl).toContain('no-store');
    expect(staffAnswer.requestId).not.toBeNull();
    expect(Object.keys(staffAnswer.body)).toEqual(staffBodyKeys);
    expectEnvelope(await send(`${mostSoldRoutes.staff}?x=1`, token), 400, 'INVALID_REQUEST');
    expectEnvelope(await send(mostSoldRoutes.staff, await accessToken(delivery)), 403, 'ACCESS_DENIED');
  }, 120_000);

it.skipIf(!inHarness)('E2E-49-31 the packaged contract: both reads pass the real loaders, carry the fixture key sets and headers, and agree element by element',
  async () => {
    const moderator = await freshUser('msmod', 'MODERATOR');
    const admin = await freshUser('msadm', 'ADMIN');
    const publicClient = createStorefrontClient({ baseUrl: apiBase() });
    // A run between two staff reads (a Dhaka-midnight run, a forced run of another spec) would change the pair: retry the
    // quiet window five times, then it is an environment block, not a failure.
    let quiet = false;
    for (let attempt = 0; attempt < 5 && !quiet; attempt += 1) {
      const first = await loadStaffMostSold(await signedIn(moderator));
      const cards = await publicClient.mostSoldProducts();
      const raw = await send(mostSoldRoutes.staff, await accessToken(moderator));
      const second = await loadStaffMostSold(await signedIn(moderator));
      if (first.calculatedAt !== second.calculatedAt) continue;
      quiet = true;

      expect(raw.status).toBe(200);
      expect(raw.cacheControl, 'the staff answer is no-store').toContain('no-store');
      expect(raw.requestId, 'the staff answer is correlated').toBeTruthy();
      expect(Object.keys(raw.body)).toEqual(Object.keys(contract.staff.calculated));
      for (const row of raw.body.items as Record<string, unknown>[]) expect(Object.keys(row)).toEqual(staffRowKeys);
      expect(projectStaffMostSold(raw.body), 'the strict projection accepts the real body').toEqual(raw.body);
      checkStaffBody(raw.body);
      expect(first).toEqual(second);

      const publicRaw = await send(mostSoldRoutes.public, null);
      expect(publicRaw.requestId, 'the public answer is correlated').toBeTruthy();
      expect(publicRaw.cacheControl).toBe('no-store');
      expect(Object.keys(publicRaw.body)).toEqual(Object.keys(contract.public.calculated));
      for (const card of publicRaw.body.items as Record<string, unknown>[]) {
        expect(Object.keys(card).sort()).toEqual(Object.keys(contract.public.calculated.items[0]).sort());
      }
      expect(cards).toEqual(checkPublicBody(publicRaw.body));
      expectParity(cards as never, second);

      const adminRead = await loadStaffMostSold(await signedIn(admin));
      expect(adminRead, 'an Admin reads the same ranking as a Moderator').toEqual(second);
    }
    if (!quiet) throw new Error('ENVIRONMENT BLOCK: a Most Sold run happened inside every quiet window; rerun');
  }, 180_000);
