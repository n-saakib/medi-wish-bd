import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  formatReport, isolationHeld, parseProbeArguments, probeIsolation, runProbe, urlRule, usage,
  type InstanceName,
} from '../tools/environment-isolation-probe';

// U-54-04: the Ticket 54 T3 consumer against a mocked fetch that plays two separate instances. No server is started.

const origins: Record<InstanceName, string> = { production: 'http://127.0.0.1:18121', testing: 'http://127.0.0.1:18122' };

type Leak = { credential: 'bearer' | 'refresh' | 'guest-order'; at: InstanceName };

/**
 * Two instances, each with its own users, access tokens, refresh cookies, CSRF pairs and guest-order grants, like two
 * databases. A `leak` makes one instance accept every credential of that kind, as a shared database would. Every
 * credential and password it sees or issues is collected in `secrets`.
 */
function twoInstances(leak?: Leak) {
  const secrets = new Set<string>();
  const issue = (kind: string) => {
    const value = `${kind}-${randomBytes(6).toString('hex')}`;
    secrets.add(value);
    return value;
  };
  const state = Object.fromEntries((['production', 'testing'] as const).map((name) => [name, {
    users: new Map<string, string>(), tokens: new Set<string>(), refresh: new Set<string>(), csrf: new Set<string>(),
    guest: new Set<string>(),
  }])) as Record<InstanceName, { users: Map<string, string>; tokens: Set<string>; refresh: Set<string>;
    csrf: Set<string>; guest: Set<string> }>;
  const guestCookie = (name: InstanceName) => {
    const value = issue(`guest-${name}`);
    state[name].guest.add(value);
    return value;
  };
  const requests: { instance: InstanceName; method: string; path: string; headers: Headers }[] = [];

  const fetch = vi.fn(async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const instance = (Object.keys(origins) as InstanceName[]).find((name) => origins[name] === url.origin);
    if (!instance) throw new TypeError('fetch failed');
    const own = state[instance];
    const headers = new Headers(init.headers);
    const method = init.method ?? 'GET';
    requests.push({ instance, method, path: url.pathname, headers });
    const cookies = new Map((headers.get('cookie') ?? '').split(';').map((part) => part.trim()).filter(Boolean)
      .map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));
    const accepts = (credential: Leak['credential'], set: Set<string>, value: string | undefined) =>
      value !== undefined && (set.has(value) || (leak?.credential === credential && leak.at === instance));
    const refused = () => new Response(JSON.stringify({ code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.' }),
      { status: 401 });
    const route = `${method} ${url.pathname}`;

    if (route === 'POST /api/auth/register') {
      const body = JSON.parse(String(init.body)) as { username: string; mobile: string; password: string };
      secrets.add(body.password);
      own.users.set(body.username, body.password);
      return new Response(JSON.stringify({ username: body.username, mobile: body.mobile }), { status: 201 });
    }
    if (route === 'POST /api/auth/login') {
      const body = JSON.parse(String(init.body)) as { identifier: string; password: string };
      if (own.users.get(body.identifier) !== body.password) return refused();
      const accessToken = issue(`bearer-${instance}`);
      const refresh = issue(`refresh-${instance}`);
      own.tokens.add(accessToken);
      own.refresh.add(refresh);
      return new Response(JSON.stringify({ accessToken }),
        { status: 200, headers: [['Set-Cookie', `MW_REFRESH=${refresh}; Path=/api/auth; HttpOnly`]] });
    }
    if (route === 'GET /api/user/me') {
      const token = headers.get('authorization')?.replace(/^Bearer /, '');
      return accepts('bearer', own.tokens, token) ? new Response('{"username":"x"}', { status: 200 }) : refused();
    }
    if (route === 'GET /api/auth/csrf') {
      const token = issue(`csrf-${instance}`);
      own.csrf.add(token);
      return new Response(JSON.stringify({ csrfToken: token }),
        { status: 200, headers: [['Set-Cookie', `XSRF-TOKEN=${token}; Path=/`]] });
    }
    if (route === 'POST /api/auth/refresh') {
      const csrf = headers.get('x-xsrf-token') ?? '';
      if (!own.csrf.has(csrf) || cookies.get('XSRF-TOKEN') !== csrf) return new Response(null, { status: 403 });
      const presented = cookies.get('MW_REFRESH');
      if (!accepts('refresh', own.refresh, presented)) return refused();
      own.refresh.delete(presented ?? '');
      const rotated = issue(`refresh-${instance}`);
      own.refresh.add(rotated);
      return new Response(JSON.stringify({ accessToken: issue(`bearer-${instance}`) }),
        { status: 200, headers: [['Set-Cookie', `MW_REFRESH=${rotated}; Path=/api/auth; HttpOnly`]] });
    }
    if (route === 'GET /api/guest-orders/current') {
      return accepts('guest-order', own.guest, cookies.get('MW_GUEST_ORDER'))
        ? new Response('{"trackingNumber":"MW-0000-0000"}', { status: 200 }) : refused();
    }
    return new Response(null, { status: 404 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, secrets, requests, guestCookie };
}

function captured() {
  const lines: string[] = [];
  return { lines, output: { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) } };
}

describe('parseProbeArguments', () => {
  it.each([
    [['http://127.0.0.1:18121', 'http://127.0.0.1:18122'], 'http://127.0.0.1:18121', 'http://127.0.0.1:18122'],
    [['http://localhost:18121/', 'https://[::1]:18122'], 'http://localhost:18121', 'https://[::1]:18122'],
  ])('U-54-04 accepts two loopback origins %j', (args, production, testing) => {
    expect(parseProbeArguments(args)).toEqual({ production, testing });
  });

  it.each([[[]], [['http://127.0.0.1:18121']], [['http://127.0.0.1:1', 'http://127.0.0.1:2', 'http://127.0.0.1:3']]])(
    'U-54-04 refuses %j with the usage line', (args) => {
      expect(() => parseProbeArguments(args)).toThrow(usage);
    });

  it.each([
    ['not a URL', 'production'], ['a file URL', 'file:///C:/x'], ['a remote host', 'https://api.example.test'],
    ['a deceptive host', 'http://127.0.0.1.example.test:18121'], ['credentials', 'http://probe:Secret-pw@127.0.0.1:18121'],
    ['a path', 'http://127.0.0.1:18121/api'], ['a query', 'http://127.0.0.1:18121/?token=abc'],
    ['a fragment', 'http://127.0.0.1:18121/#x'],
  ])('U-54-04 refuses %s without echoing it', (_, value) => {
    expect(() => parseProbeArguments([value, 'http://127.0.0.1:18122'])).toThrow(urlRule);
    expect(() => parseProbeArguments(['http://127.0.0.1:18122', value])).toThrow(urlRule);
    try {
      parseProbeArguments([value, 'http://127.0.0.1:18122']);
    } catch (error) {
      expect((error as Error).message).toBe(urlRule);
    }
  });
});

describe('probeIsolation', () => {
  it('U-54-04 refuses every foreign replay and accepts every own one when the instances are isolated', async () => {
    const api = twoInstances();
    const rows = await probeIsolation({
      production: { baseUrl: origins.production, guestOrderCookie: api.guestCookie('production') },
      testing: { baseUrl: origins.testing, guestOrderCookie: api.guestCookie('testing') },
    }, { fetch: api.fetch });

    const pairs = [['production', 'testing', 'refused', 401], ['testing', 'production', 'refused', 401],
      ['production', 'production', 'accepted', 200], ['testing', 'testing', 'accepted', 200]] as const;
    expect(rows).toEqual((['bearer', 'refresh', 'guest-order'] as const).flatMap((credential) =>
      pairs.map(([from, to, expected, status]) => ({ credential, from, to, expected, status, pass: true }))));
    expect(isolationHeld(rows)).toBe(true);
    // Each instance got exactly one synthetic Customer, named after its environment.
    const registrations = api.requests.filter((request) => request.path === '/api/auth/register');
    expect(registrations.map((request) => request.instance)).toEqual(['production', 'testing']);
    // The refresh replay sends the target's own CSRF pair, so a 401 is the refresh decision, not a CSRF refusal.
    const refreshes = api.requests.filter((request) => request.path === '/api/auth/refresh');
    expect(refreshes.map((request) => request.instance)).toEqual(['testing', 'production', 'production', 'testing']);
  });

  it('U-54-04 leaves out guest-order rows for an instance without a guest-order cookie', async () => {
    const api = twoInstances();
    const rows = await probeIsolation({ production: { baseUrl: origins.production },
      testing: { baseUrl: origins.testing, guestOrderCookie: api.guestCookie('testing') } }, { fetch: api.fetch });

    expect(rows.filter((row) => row.credential === 'guest-order').map((row) => [row.from, row.to]))
      .toEqual([['testing', 'production'], ['testing', 'testing']]);
    expect(api.requests.some((request) => request.path === '/api/guest-orders/current' && request.instance === 'production'
      && request.headers.get('cookie')?.includes('guest-production'))).toBe(false);
  });

  it.each([
    ['bearer', 'testing'], ['refresh', 'production'], ['guest-order', 'testing'],
  ] as const)('U-54-04 fails the %s replay that %s wrongly accepts', async (credential, at) => {
    const api = twoInstances({ credential, at });
    const rows = await probeIsolation({
      production: { baseUrl: origins.production, guestOrderCookie: api.guestCookie('production') },
      testing: { baseUrl: origins.testing, guestOrderCookie: api.guestCookie('testing') },
    }, { fetch: api.fetch });

    const failed = rows.filter((row) => !row.pass);
    expect(failed).toEqual([{ credential, from: at === 'testing' ? 'production' : 'testing', to: at,
      expected: 'refused', status: 200, pass: false }]);
    expect(isolationHeld(rows)).toBe(false);
  });

  it('U-54-04 reports a non-2xx replay by status alone, without its body', async () => {
    const api = twoInstances();
    const body = `server detail ${randomBytes(4).toString('hex')}`;
    const fetch = vi.fn((input: URL | RequestInfo, init?: RequestInit) => new URL(String(input)).pathname === '/api/user/me'
      ? Promise.resolve(new Response(body, { status: 500 })) : api.fetch(input, init));
    const rows = await probeIsolation({ production: { baseUrl: origins.production }, testing: { baseUrl: origins.testing } },
      { fetch: fetch as unknown as typeof globalThis.fetch });

    expect(rows.filter((row) => row.credential === 'bearer').map((row) => [row.status, row.pass]))
      .toEqual([[500, false], [500, false], [500, false], [500, false]]);
    expect(formatReport(rows)).not.toContain(body);
    expect(formatReport(rows)).toContain('bearer production -> testing: expected refused, got 500 - FAIL');
  });

  it('U-54-04 reports a replay that outlives the timeout as timeout, and an unreachable one as unreachable', async () => {
    const api = twoInstances();
    const fetch = vi.fn((input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/user/me') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        });
      }
      if (path === '/api/guest-orders/current') return Promise.reject(new TypeError('fetch failed'));
      return api.fetch(input, init);
    });
    const rows = await probeIsolation({
      production: { baseUrl: origins.production, guestOrderCookie: api.guestCookie('production') },
      testing: { baseUrl: origins.testing },
    }, { fetch: fetch as unknown as typeof globalThis.fetch, timeoutMs: 20 });

    expect(rows.filter((row) => row.credential === 'bearer').every((row) => row.status === 'timeout' && !row.pass)).toBe(true);
    expect(rows.filter((row) => row.credential === 'guest-order').map((row) => row.status))
      .toEqual(['unreachable', 'unreachable']);
    expect(rows.filter((row) => row.credential === 'refresh').every((row) => row.pass)).toBe(true);
  });

  it('U-54-04 stops with the instance and status, not the Customer, when a sign-in step fails', async () => {
    const api = twoInstances();
    const fetch = vi.fn((input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin === origins.testing && url.pathname === '/api/auth/register') {
        return Promise.resolve(new Response('{"code":"DUPLICATE_USER"}', { status: 409 }));
      }
      return api.fetch(input, init);
    });
    const failure = probeIsolation({ production: { baseUrl: origins.production }, testing: { baseUrl: origins.testing } },
      { fetch: fetch as unknown as typeof globalThis.fetch });

    await expect(failure).rejects.toThrow('testing: Customer registration answered 409');
  });
});

describe('runProbe', () => {
  it('U-54-04 prints only names, statuses and pass/fail, and exits 0 when isolation held', async () => {
    const api = twoInstances();
    const { lines, output } = captured();

    expect(await runProbe([origins.production, origins.testing], output, { fetch: api.fetch })).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.split('\n')).toHaveLength(8);
    for (const line of lines[0]?.split('\n') ?? []) {
      expect(line).toMatch(/^(bearer|refresh) (production|testing) -> (production|testing): expected (accepted|refused), got \d{3} - pass$/);
    }
    // Every password, token, refresh cookie and CSRF value the run saw or issued stays out of the output.
    expect(api.secrets.size).toBeGreaterThan(8);
    for (const secret of api.secrets) expect(lines.join('\n')).not.toContain(secret);
    expect(lines.join('\n')).not.toMatch(/t54-(prod|testing)-|01[78]\d{8}/);
  });

  it('U-54-04 exits 1 and keeps credentials out of the output when a foreign credential is accepted', async () => {
    const api = twoInstances({ credential: 'bearer', at: 'production' });
    const { lines, output } = captured();

    expect(await runProbe([origins.production, origins.testing], output, { fetch: api.fetch })).toBe(1);
    expect(lines.join('\n')).toContain('bearer testing -> production: expected refused, got 200 - FAIL');
    for (const secret of api.secrets) expect(lines.join('\n')).not.toContain(secret);
  });

  it('U-54-04 prints one fixed line and exits 1 for bad arguments, before any request', async () => {
    const api = twoInstances();
    const { lines, output } = captured();

    expect(await runProbe(['http://probe:Secret-pw@127.0.0.1:18121', origins.testing], output, { fetch: api.fetch })).toBe(1);
    expect(lines).toEqual([urlRule]);
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('U-54-04 reports a fetch that throws as unreachable, without the error message', async () => {
    const { lines, output } = captured();
    const fetch = vi.fn(() => { throw new RangeError('Bearer leaked-token-value'); });

    expect(await runProbe([origins.production, origins.testing], output,
      { fetch: fetch as unknown as typeof globalThis.fetch })).toBe(1);
    expect(lines).toEqual(['production: Customer registration answered unreachable']);
  });
});
