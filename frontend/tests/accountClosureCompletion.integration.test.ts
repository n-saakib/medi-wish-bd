import { randomBytes, randomInt } from 'node:crypto';
import { expect, it } from 'vitest';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { testSchemaVariable } from './browser/testApi';

// Ticket 47 at the real API in plain Node (N-47-01, Sanity failure path): `GET /api/user/me/closure` refuses a caller
// without a Bearer token with the bounded 401. Under the harness a fresh Customer K with no Orders requests closure with
// the right password and the closure completes at once (200, `CLOSED`, `openItems` 0, the three exact keys); signing in
// with the same password is then the bounded 401 `AUTHENTICATION_FAILED`, and a fresh Customer K2 reads its progress
// (200, `ACTIVE`) as the positive control. The routes and bodies are inlined: plain fetch, not a client module, as
// N-46-01. No sweep is needed: nothing is open, so completion is immediate.
// Written test-first on 2026-12-19: until the feature exists the closure request answers `CLOSURE_REQUESTED`, not `CLOSED`.

const closurePath = '/api/user/me/closure';
const loginPath = '/api/auth/login';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A synthetic User without an email, so no email notice is written. */
function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}
type SyntheticUser = ReturnType<typeof syntheticUser>;

/** A fresh access token per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

type Answer = { status: number; cacheControl: string; requestId: string | null; text: string; body: Record<string, unknown> };

/** One request with an optional Bearer token and JSON body, read as status, headers, raw text and JSON body. */
async function send(path: string, token: string | null, init: { method?: 'GET' | 'POST'; json?: unknown } = {}):
  Promise<Answer> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(new URL(path, apiBase()), {
    method: init.method ?? 'GET', headers, body: init.json === undefined ? undefined : JSON.stringify(init.json),
  });
  const text = await response.text();
  return { status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), text, body: JSON.parse(text) as Record<string, unknown> };
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

it('N-47-01 the closure read refuses a caller without a Bearer token with the bounded 401', async () => {
  expectEnvelope(await send(closurePath, null), 401, 'AUTHENTICATION_REQUIRED');
}, 120_000);

/** Customers are fresh and the closure completes at once, so this case needs only a running backend with a schema. */
it.skipIf(!process.env[testSchemaVariable])(
  'N-47-01 a Customer with nothing open closes at once (200 CLOSED), then signing in is the bounded 401 and a fresh Customer reads ACTIVE',
  async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('closecust');
    const control = syntheticUser('closecontrol');
    await registerUser(customer, { baseUrl });
    await registerUser(control, { baseUrl });

    const closed = await send(closurePath, await accessToken(customer),
      { method: 'POST', json: { currentPassword: customer.password } });
    expect(closed.status).toBe(200);
    expect(closed.cacheControl).toContain('no-store');
    expect(Object.keys(closed.body).sort()).toEqual(['openItems', 'requestedAt', 'state']);
    expect(closed.body.state).toBe('CLOSED');
    expect(closed.body.openItems).toBe(0);
    expect(typeof closed.body.requestedAt).toBe('string');

    const refused = await send(loginPath, null, {
      method: 'POST', json: { identifier: customer.username, password: customer.password },
    });
    expectEnvelope(refused, 401, 'AUTHENTICATION_FAILED');

    const progress = await send(closurePath, await accessToken(control));
    expect(progress.status).toBe(200);
    expect(progress.cacheControl).toContain('no-store');
    expect(Object.keys(progress.body).sort()).toEqual(['openItems', 'requestedAt', 'state']);
    expect(progress.body.state).toBe('ACTIVE');
    expect(progress.body.openItems).toBe(0);
    expect(progress.body.requestedAt).toBeNull();
  }, 120_000);
