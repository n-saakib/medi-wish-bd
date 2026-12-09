import { randomBytes, randomInt } from 'node:crypto';
import path from 'node:path';

/**
 * Ticket 54 (54.T3): replays each environment's credentials against the other one. Given the production and testing
 * API origins, it registers and signs in a synthetic Customer on each, then sends each Bearer token, refresh cookie and
 * (when the caller supplies one) guest-order access cookie to the other instance, which must refuse it, and to its own
 * instance, which must accept it. Only instance names, status codes and pass/fail are reported: never a token, cookie,
 * password, username or response body.
 */

export const instanceNames = ['production', 'testing'] as const;
export type InstanceName = typeof instanceNames[number];
export type Credential = 'bearer' | 'refresh' | 'guest-order';
/** An HTTP status, or why there was none. */
export type ReplayStatus = number | 'timeout' | 'unreachable' | 'invalid-response';
export type ReplayRow = {
  credential: Credential;
  from: InstanceName;
  to: InstanceName;
  expected: 'accepted' | 'refused';
  status: ReplayStatus;
  pass: boolean;
};
/** One instance: its API origin and, optionally, a guest-order access cookie value the caller obtained there. */
export type ProbeTarget = { baseUrl: string; guestOrderCookie?: string };
export type ProbeOptions = { fetch?: typeof globalThis.fetch; timeoutMs?: number };

export const usage = 'Usage: node tools/environment-isolation-probe.ts <production-api-url> <testing-api-url>';
export const urlRule = 'Each API URL must be a loopback http or https origin without credentials, path or query';

/** A failure whose message is fixed text, an instance name or a status, so the command may print it. */
class ProbeError extends Error {}

const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]'];
const refreshCookie = 'MW_REFRESH';
const guestOrderCookie = 'MW_GUEST_ORDER';
const csrfCookie = 'XSRF-TOKEN';
/** Own credentials are accepted with 200; a foreign one gets the API's ordinary 401 (Ticket 54 plan, section 6.3). */
const expectedStatus = { accepted: 200, refused: 401 } as const;

/** The production and testing origins from the two command-line arguments; the probe only ever talks to loopback. */
export function parseProbeArguments(args: readonly string[]): Record<InstanceName, string> {
  if (args.length !== 2) throw new ProbeError(usage);
  const [production, testing] = args.map(loopbackOrigin);
  return { production, testing };
}

function loopbackOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProbeError(urlRule);
  }
  if (!['http:', 'https:'].includes(url.protocol) || !loopbackHosts.includes(url.hostname) || url.username !== ''
    || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '') throw new ProbeError(urlRule);
  return url.origin;
}

type Sent = Response | 'timeout' | 'unreachable';

async function send(fetcher: typeof globalThis.fetch, url: URL, init: RequestInit, timeoutMs: number): Promise<Sent> {
  try {
    return await fetcher(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    return error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'unreachable';
  }
}

/** The status of a replay, whose body is discarded unread. */
async function statusOf(sent: Sent): Promise<ReplayStatus> {
  if (typeof sent === 'string') return sent;
  await sent.body?.cancel().catch(() => undefined);
  return sent.status;
}

function cookieValue(response: Response, name: string): string | undefined {
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(';')[0]?.trim() ?? '';
    if (pair.startsWith(`${name}=`) && pair.length > name.length + 1) return pair.slice(name.length + 1);
  }
  return undefined;
}

type Session = { bearer: string; refresh: string };

/** Registers and signs in a synthetic Customer (`t54-prod-…` or `t54-testing-…`); failures name only instance and status. */
async function signInCustomer(name: InstanceName, baseUrl: string, fetcher: typeof globalThis.fetch, timeoutMs: number)
  : Promise<Session> {
  const user = {
    username: `t54-${name === 'production' ? 'prod' : 'testing'}-${randomBytes(3).toString('hex')}`,
    mobile: `${name === 'production' ? '017' : '018'}${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}`,
  };
  const json = { 'Content-Type': 'application/json' };
  const registered = await send(fetcher, new URL('/api/auth/register', baseUrl),
    { method: 'POST', headers: json, body: JSON.stringify(user) }, timeoutMs);
  const registration = await statusOf(registered);
  if (registration !== 201) throw new ProbeError(`${name}: Customer registration answered ${registration}`);
  const login = await send(fetcher, new URL('/api/auth/login', baseUrl),
    { method: 'POST', headers: json, body: JSON.stringify({ identifier: user.username, password: user.password }) }, timeoutMs);
  if (typeof login === 'string' || login.status !== 200) throw new ProbeError(`${name}: Customer sign-in answered ${await statusOf(login)}`);
  const refresh = cookieValue(login, refreshCookie);
  let bearer: unknown;
  try {
    bearer = ((await login.json()) as { accessToken?: unknown }).accessToken;
  } catch {
    bearer = undefined;
  }
  if (typeof bearer !== 'string' || bearer === '' || refresh === undefined) {
    throw new ProbeError(`${name}: Customer sign-in answered invalid-response`);
  }
  return { bearer, refresh };
}

/** `POST /api/auth/refresh` on `baseUrl` with `refresh` and that instance's own double-submit CSRF pair. */
async function replayRefresh(baseUrl: string, refresh: string, fetcher: typeof globalThis.fetch, timeoutMs: number)
  : Promise<ReplayStatus> {
  const csrf = await send(fetcher, new URL('/api/auth/csrf', baseUrl), { method: 'GET' }, timeoutMs);
  if (typeof csrf === 'string' || csrf.status !== 200) return statusOf(csrf);
  let token: unknown;
  try {
    token = ((await csrf.json()) as { csrfToken?: unknown }).csrfToken;
  } catch {
    token = undefined;
  }
  const cookie = cookieValue(csrf, csrfCookie);
  if (typeof token !== 'string' || cookie === undefined) return 'invalid-response';
  return statusOf(await send(fetcher, new URL('/api/auth/refresh', baseUrl), {
    method: 'POST', headers: { Cookie: `${csrfCookie}=${cookie}; ${refreshCookie}=${refresh}`, 'X-XSRF-TOKEN': token },
  }, timeoutMs));
}

/**
 * Signs in one synthetic Customer per instance and replays its credentials: for each credential, both foreign replays
 * first, then both own ones (an own refresh rotates the refresh cookie). Guest-order rows appear only for instances
 * whose target carries a `guestOrderCookie`. Resolves to one row per replay; rejects only when a sign-in fails.
 */
export async function probeIsolation(targets: Record<InstanceName, ProbeTarget>, options: ProbeOptions = {})
  : Promise<ReplayRow[]> {
  const fetcher = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const sessions = {} as Record<InstanceName, Session>;
  for (const name of instanceNames) sessions[name] = await signInCustomer(name, targets[name].baseUrl, fetcher, timeoutMs);

  const pairs: [InstanceName, InstanceName][] = [
    ['production', 'testing'], ['testing', 'production'], ['production', 'production'], ['testing', 'testing'],
  ];
  const rows: ReplayRow[] = [];
  for (const credential of ['bearer', 'refresh', 'guest-order'] as const) {
    for (const [from, to] of pairs) {
      const target = targets[to].baseUrl;
      let status: ReplayStatus;
      if (credential === 'bearer') {
        status = await statusOf(await send(fetcher, new URL('/api/user/me', target),
          { method: 'GET', headers: { Authorization: `Bearer ${sessions[from].bearer}` } }, timeoutMs));
      } else if (credential === 'refresh') {
        status = await replayRefresh(target, sessions[from].refresh, fetcher, timeoutMs);
      } else {
        const cookie = targets[from].guestOrderCookie;
        if (cookie === undefined) continue;
        status = await statusOf(await send(fetcher, new URL('/api/guest-orders/current', target),
          { method: 'GET', headers: { Cookie: `${guestOrderCookie}=${cookie}` } }, timeoutMs));
      }
      const expected = from === to ? 'accepted' : 'refused';
      rows.push({ credential, from, to, expected, status, pass: status === expectedStatus[expected] });
    }
  }
  return rows;
}

/** One line per replay, for example `bearer production -> testing: expected refused, got 401 - pass`. */
export function formatReport(rows: readonly ReplayRow[]): string {
  return rows.map((row) => `${row.credential} ${row.from} -> ${row.to}: expected ${row.expected}, got ${row.status}`
    + ` - ${row.pass ? 'pass' : 'FAIL'}`).join('\n');
}

/** True only when at least one replay ran and every replay matched its expectation. */
export function isolationHeld(rows: readonly ReplayRow[]): boolean {
  return rows.length > 0 && rows.every((row) => row.pass);
}

type ProbeOutput = { log: (line: string) => void; error: (line: string) => void };

/** The command: prints the report (or one fixed error line) and returns the exit code, 0 only when isolation held. */
export async function runProbe(args: readonly string[], output: ProbeOutput = console, options: ProbeOptions = {})
  : Promise<number> {
  try {
    const origins = parseProbeArguments(args);
    const rows = await probeIsolation({ production: { baseUrl: origins.production }, testing: { baseUrl: origins.testing } },
      options);
    output.log(formatReport(rows));
    return isolationHeld(rows) ? 0 : 1;
  } catch (error) {
    output.error(error instanceof ProbeError ? error.message : 'The environment isolation probe failed');
    return 1;
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await runProbe(process.argv.slice(2));
}
