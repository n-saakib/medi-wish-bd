import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Ticket 57: checks a hosted site from outside. `check` asks for the public probes, the home page and the hidden
 * metrics; the journey places one COD Order for a new synthetic User and reads it back. Only step names, status codes
 * and pass/FAIL are reported. The deploy script runs this file with plain node, so it imports node built-ins only.
 */

export type JourneyCommand = { mode: 'check'; origin: string } | { mode: 'journey'; origin: string; fee: string };
export type JourneyOptions = {
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  /** How long `check` waits for the site, for example for its first certificate. */
  waitMs?: number;
  intervalMs?: number;
};

export const usage = 'Usage: node tools/hosted-journey.ts check <origin> | <origin> <expected-delivery-fee>';
export const originRule = 'The origin must be an https, or loopback http, origin without credentials, path or query';

/** A failure whose message is fixed text, a step name or a status, so the command may print it. */
class ProbeError extends Error {}

const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]'];
/** The Product the operator imports before the first journey. */
const productName = 'Journey Test Tablet';
/** Every run delivers to this mobile; no operator uses the 010 prefix. */
const deliveryMobile = '01000000057';
const checks = [
  ['liveness', '/actuator/health/liveness', 200],
  ['readiness', '/actuator/health/readiness', 200],
  ['home', '/', 200],
  ['metrics', '/actuator/metrics', 404],
] as const;

export function parseJourneyArguments(args: readonly string[]): JourneyCommand {
  if (args.length !== 2) throw new ProbeError(usage);
  const [first, second] = args;
  if (first === 'check') return { mode: 'check', origin: siteOrigin(second) };
  return { mode: 'journey', origin: siteOrigin(first), fee: second };
}

function siteOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProbeError(originRule);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.includes(url.hostname));
  if (!secure || url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== ''
    || url.hash !== '') throw new ProbeError(originRule);
  return url.origin;
}

/** A status, or why there was none, with the JSON body when there is one. */
type Reply = { status: number | 'timeout' | 'unreachable'; body?: unknown };
type Send = (route: string, init?: RequestInit) => Promise<Reply>;
type Output = { log: (line: string) => void; error: (line: string) => void };

function sender(origin: string, fetcher: typeof globalThis.fetch, timeoutMs: number): Send {
  return async (route, init) => {
    try {
      const response = await fetcher(new URL(route, origin),
        { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      return { status: response.status, body: await response.json().catch(() => undefined) };
    } catch (error) {
      const timedOut = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
      return { status: timedOut ? 'timeout' : 'unreachable' };
    }
  };
}

/** Prints the step's line; a failed step ends the run. */
function report(output: Output, step: string, reply: Reply, passed: boolean): void {
  const line = `${step} ${reply.status} - `;
  if (!passed) throw new ProbeError(`${line}FAIL`);
  output.log(`${line}pass`);
}

async function checkSite(send: Send, output: Output, waitMs: number, intervalMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  for (const [step, route, expected] of checks) {
    let reply = await send(route);
    while (reply.status !== expected && Date.now() < deadline) {
      await sleep(intervalMs);
      reply = await send(route);
    }
    report(output, step, reply, reply.status === expected);
  }
}

/** Money is a two-decimal string; the sum is made in whole paisa. */
function sum(price: string, fee: string): string {
  return ((Math.round(Number(price) * 100) + Math.round(Number(fee) * 100)) / 100).toFixed(2);
}

function json(method: string, body: unknown, bearer: Record<string, string> = {}): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json', ...bearer }, body: JSON.stringify(body) };
}

type Found = { items?: { id: string; name: string; price?: { price?: string } }[] };
type Placed = { order?: { trackingNumber?: string; summary?: { total?: string } } };
type History = { items?: { id: string; trackingNumber: string; total: string }[] };
type Detail = { trackingNumber?: string; summary?: { total?: string } };

async function journey(send: Send, output: Output, fee: string): Promise<void> {
  const health = await send('/actuator/health/readiness');
  report(output, 'health', health, health.status === 200);

  const search = await send('/api/products/search', json('POST', { q: productName }));
  const found = (search.body as Found | undefined)?.items?.filter((item) => item.name === productName) ?? [];
  const product = found.length === 1 ? found[0] : undefined;
  const price = product?.price?.price;
  report(output, 'product', search, search.status === 200 && price !== undefined);

  const delivery = await send('/api/checkout/delivery-fee');
  report(output, 'fee', delivery,
    delivery.status === 200 && (delivery.body as { deliveryFee?: string } | undefined)?.deliveryFee === fee);

  const user = {
    username: `t57-${randomBytes(4).toString('hex')}`,
    mobile: `010${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}`,
  };
  const registered = await send('/api/auth/register', json('POST', user));
  report(output, 'register', registered, registered.status === 201);

  const login = await send('/api/auth/login', json('POST', { identifier: user.username, password: user.password }));
  const token = (login.body as { accessToken?: string } | undefined)?.accessToken;
  report(output, 'sign in', login, login.status === 200 && Boolean(token));
  const bearer = { Authorization: `Bearer ${token}` };

  // An account Order is accepted only for what is in the account's Cart.
  const cart = await send(`/api/user/me/cart/lines/${product!.id}`, json('PUT', { quantity: 1 }, bearer));
  report(output, 'cart', cart, cart.status === 200);

  const total = sum(price!, fee);
  const placed = await send('/api/user/me/orders', json('POST', {
    placementId: randomUUID(),
    paymentMethod: 'COD',
    lines: [{ productId: product!.id, quantity: 1 }],
    address: { recipientName: 'Journey Test', mobile: deliveryMobile, addressLine: '1 Test Road', city: 'Dhaka' },
    expectedTotal: total,
  }, bearer));
  const order = (placed.body as Placed | undefined)?.order;
  report(output, 'order', placed, placed.status === 201 && order?.summary?.total === total);

  const history = await send('/api/user/me/orders?page=0', { headers: bearer });
  const listed = (history.body as History | undefined)?.items
    ?.find((item) => item.trackingNumber === order?.trackingNumber && item.total === total);
  const read = listed ? await send(`/api/user/me/orders/${listed.id}`, { headers: bearer }) : history;
  const detail = read.body as Detail | undefined;
  report(output, 'read back', read, listed !== undefined && read.status === 200
    && detail?.trackingNumber === order?.trackingNumber && detail?.summary?.total === total);

  const staff = await send('/api/staff/me', { headers: bearer });
  report(output, 'refused', staff,
    staff.status === 403 && (staff.body as { code?: string } | undefined)?.code === 'ACCESS_DENIED');
}

/** The command: one line per step, and the exit code, 0 only when every step passed. */
export async function runHostedJourney(args: readonly string[], output: Output = console, options: JourneyOptions = {})
  : Promise<number> {
  try {
    const command = parseJourneyArguments(args);
    const send = sender(command.origin, options.fetch ?? globalThis.fetch, options.timeoutMs ?? 10_000);
    if (command.mode === 'check') {
      await checkSite(send, output, options.waitMs ?? 300_000, options.intervalMs ?? 5_000);
    } else {
      await journey(send, output, command.fee);
    }
    return 0;
  } catch (error) {
    output.error(error instanceof ProbeError ? error.message : 'The hosted journey failed');
    return 1;
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await runHostedJourney(process.argv.slice(2));
}
