import { describe, expect, it } from 'vitest';
import { readMetric, readOperationalHealth } from './operationalSignals.ts';

// Ticket 53 U-53-F1: the T3 consumer of the staff (Admin, Moderator) diagnostics (`GET /actuator/health`, `GET /actuator/metrics/{name}`,
// impl plan 4.1-4.3). Every case injects fetch, so no backend is needed. A `503` health body is data (any active alert
// makes the whole health `DOWN`; Boot may also answer `OUT_OF_SERVICE`), never an error; `401`/`403`/`500`/timeouts
// become bounded states; the result is a strict projection (overall `status` and the 4.2 `operations` component) that
// never carries the token or any field outside it.
// Written test-first on 2026-12-09, before `tests/operationalSignals.ts` exists.

const baseUrl = 'http://127.0.0.1:8080';
const token = 'synthetic-admin-access-token-7f3a';

type Call = { url: string; init: RequestInit | undefined };

/** A fetch that records each call and answers with `answer()`. */
function recordingFetch(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return answer();
  };
  return { calls, fetch };
}

/** The impl plan 4.2 example body, with `status` for the whole health and the `operations` component. */
function healthBody(status: 'UP' | 'DOWN' | 'OUT_OF_SERVICE', operations: Record<string, unknown>) {
  return {
    status, groups: ['liveness', 'readiness'], components: {
      operations,
      db: { status: 'UP', details: { database: 'PostgreSQL', validationQuery: 'isValid()' } },
      diskSpace: { status: 'UP', details: { total: 0, free: 0, threshold: 10485760, path: 'C:\\synthetic\\private', exists: true } },
      livenessState: { status: 'UP' }, ping: { status: 'UP' }, readinessState: { status: 'UP' },
    },
  };
}

const stalledDetails = {
  checkedAt: '2026-12-09T08:15:00.123456Z', worker: 'STALLED', lastPassAt: '2026-12-09T08:09:30Z',
  oldestOverdue: { due: 'PT16M', expiredLease: null, queued: 'PT16M2S' },
  recentlyExhausted: 0, activeAlerts: ['NOTIFICATION_WORKER_STALLED', 'NOTIFICATIONS_OVERDUE'],
};

const runningDetails = {
  checkedAt: '2026-12-09T08:20:00Z', worker: 'RUNNING', lastPassAt: '2026-12-09T08:19:58Z',
  oldestOverdue: { due: null, expiredLease: null, queued: null }, recentlyExhausted: 0, activeAlerts: [],
};

/** A bounded backend error envelope whose message and request id must never reach the result. */
function envelope(status: number, code: string) {
  return Response.json({ code, message: 'Synthetic internal detail 91c2', requestId: 'req-synthetic-55e1' }, { status });
}

describe('Ticket 53 operational health consumer', () => {
  it('U-53-F1 reads Admin health with the Bearer token and projects a 200 UP body', async () => {
    const { calls, fetch } = recordingFetch(() => Response.json(healthBody('UP', { status: 'UP', details: runningDetails })));

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${baseUrl}/actuator/health`);
    expect(calls[0].init?.method ?? 'GET').toBe('GET');
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe(`Bearer ${token}`);
    expect(calls[0].init?.cache).toBe('no-store');
    expect(calls[0].init?.redirect).toBe('error');
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect(result).toEqual({
      state: 'ok',
      value: { status: 'UP', operations: { status: 'UP', ...runningDetails } },
    });
  });

  it('U-53-F1 treats a 503 DOWN health body as data, not as an error', async () => {
    const { fetch } = recordingFetch(() =>
      Response.json(healthBody('DOWN', { status: 'DOWN', details: stalledDetails }), { status: 503 }));

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(result).toEqual({
      state: 'ok',
      value: { status: 'DOWN', operations: { status: 'DOWN', ...stalledDetails } },
    });
  });

  it('U-53-F1 treats a 503 OUT_OF_SERVICE health body as data', async () => {
    const { fetch } = recordingFetch(() =>
      Response.json(healthBody('OUT_OF_SERVICE', { status: 'UP', details: runningDetails }), { status: 503 }));

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(result).toEqual({ state: 'ok', value: { status: 'OUT_OF_SERVICE', operations: { status: 'UP', ...runningDetails } } });
  });

  it('U-53-F1 reads operations UNKNOWN before the first check with empty signals', async () => {
    const { fetch } = recordingFetch(() => Response.json(healthBody('UP', { status: 'UNKNOWN' })));

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(result).toEqual({
      state: 'ok',
      value: {
        status: 'UP',
        operations: {
          status: 'UNKNOWN', checkedAt: null, worker: null, lastPassAt: null, oldestOverdue: null,
          recentlyExhausted: null, activeAlerts: [],
        },
      },
    });
  });

  it.each([
    [401, 'AUTHENTICATION_REQUIRED', 'unauthenticated'],
    [403, 'ACCESS_DENIED', 'forbidden'],
    [500, 'INTERNAL_ERROR', 'server-error'],
  ])('U-53-F1 maps health %i to the bounded %s state without copying the envelope', async (status, code, state) => {
    const { fetch } = recordingFetch(() => envelope(status, code));

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(result).toEqual({ state });
    expect(JSON.stringify(result)).not.toMatch(/Synthetic internal detail|req-synthetic|synthetic-admin-access-token/);
  });

  it('U-53-F1 bounds a slow health read as unavailable', async () => {
    const result = await readOperationalHealth(baseUrl, token, {
      timeoutMs: 20,
      fetch: async (_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(Response.json(healthBody('UP', { status: 'UP', details: runningDetails }))), 1_000);
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('timeout', 'TimeoutError')); });
      }),
    });

    expect(result).toEqual({ state: 'unavailable' });
  });

  it('U-53-F1 reports a failed connection as unavailable without its message', async () => {
    const result = await readOperationalHealth(baseUrl, token, {
      fetch: async () => { throw new Error(`connect failed with Bearer ${token}`); },
    });

    expect(result).toEqual({ state: 'unavailable' });
  });

  it.each([
    ['invalid JSON', () => new Response('internal server detail', { status: 200 })],
    ['a 200 status with a DOWN body', () => Response.json(healthBody('DOWN', { status: 'DOWN', details: stalledDetails }))],
    ['a 503 status with an UP body', () => Response.json(healthBody('UP', { status: 'UP', details: runningDetails }), { status: 503 })],
    ['no operations component', () => Response.json({ status: 'UP', components: { ping: { status: 'UP' } } })],
    ['an unknown operations status', () => Response.json(healthBody('UP', { status: 'MAYBE' }))],
    ['an unknown worker state', () => Response.json(healthBody('UP', { status: 'UP', details: { ...runningDetails, worker: 'SLEEPING' } }))],
    ['a non-list of active alerts', () => Response.json(healthBody('UP', { status: 'UP', details: { ...runningDetails, activeAlerts: 'ALL' } }))],
    ['an unexpected HTTP status', () => Response.json({ status: 'UP' }, { status: 418 })],
  ])('U-53-F1 rejects %s as invalid-response without copying details', async (_name, answer) => {
    const { fetch } = recordingFetch(answer);

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(result).toEqual({ state: 'invalid-response' });
  });

  it('U-53-F1 never carries the token or fields outside the 4.2 projection', async () => {
    const body = healthBody('DOWN', {
      status: 'DOWN',
      details: { ...stalledDetails, recipient: 'ops-a@example.test', trackingNumber: 'MW-SYNTH-0042', sql: 'select * from orders' },
    });
    const leaky = { ...body, trackingNumber: 'MW-SYNTH-0042', components: { ...body.components, mail: { status: 'UP', details: { host: 'smtp.private.test' } } } };
    const { fetch } = recordingFetch(() => Response.json(leaky, { status: 503 }));

    const result = await readOperationalHealth(baseUrl, token, { fetch });

    expect(result.state).toBe('ok');
    if (result.state !== 'ok') return;
    expect(Object.keys(result.value).sort()).toEqual(['operations', 'status']);
    expect(Object.keys(result.value.operations).sort()).toEqual([
      'activeAlerts', 'checkedAt', 'lastPassAt', 'oldestOverdue', 'recentlyExhausted', 'status', 'worker',
    ]);
    const printed = JSON.stringify(result);
    for (const secret of [token, 'ops-a@example.test', 'MW-SYNTH-0042', 'select * from', 'smtp.private.test',
      'C:\\\\synthetic', 'PostgreSQL', 'isValid()', 'groups']) {
      expect(printed).not.toContain(secret);
    }
  });
});

describe('Ticket 53 named meter consumer', () => {
  it('U-53-F1 reads one named meter with the Bearer token and keeps only name and measurements', async () => {
    const { calls, fetch } = recordingFetch(() => Response.json({
      name: 'http.server.requests', description: 'Duration of HTTP server request handling', baseUnit: 'seconds',
      measurements: [{ statistic: 'COUNT', value: 3 }, { statistic: 'TOTAL_TIME', value: 0.25 }, { statistic: 'MAX', value: 0.1 }],
      availableTags: [{ tag: 'uri', values: ['/api/orders/MW-SYNTH-0042'] }, { tag: 'status', values: ['200', '503'] }],
    }));

    const result = await readMetric(baseUrl, token, 'http.server.requests', { fetch });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${baseUrl}/actuator/metrics/http.server.requests`);
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe(`Bearer ${token}`);
    expect(calls[0].init?.cache).toBe('no-store');
    expect(result).toEqual({
      state: 'ok',
      value: {
        name: 'http.server.requests',
        measurements: [{ statistic: 'COUNT', value: 3 }, { statistic: 'TOTAL_TIME', value: 0.25 }, { statistic: 'MAX', value: 0.1 }],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/MW-SYNTH-0042|synthetic-admin-access-token/);
  });

  it('U-53-F1 reads a custom gauge reported as "NaN" before the first pass or check as no value', async () => {
    const name = 'mediwish.notifications.worker.heartbeat.age';
    const { fetch } = recordingFetch(() => Response.json({
      name, baseUnit: 'seconds', measurements: [{ statistic: 'VALUE', value: 'NaN' }], availableTags: [],
    }));

    expect(await readMetric(baseUrl, token, name, { fetch })).toEqual({
      state: 'ok', value: { name, measurements: [{ statistic: 'VALUE', value: null }] },
    });
  });

  it.each([
    [401, 'AUTHENTICATION_REQUIRED', 'unauthenticated'],
    [403, 'ACCESS_DENIED', 'forbidden'],
    [500, 'INTERNAL_ERROR', 'server-error'],
    [404, 'NOT_FOUND', 'not-found'],
  ])('U-53-F1 maps metric %i to the bounded %s state', async (status, code, state) => {
    const { fetch } = recordingFetch(() => envelope(status, code));

    expect(await readMetric(baseUrl, token, 'http.server.requests', { fetch })).toEqual({ state });
  });

  it.each([
    ['a different meter name', () => Response.json({ name: 'jvm.memory.used', measurements: [] })],
    ['missing measurements', () => Response.json({ name: 'http.server.requests' })],
    ['a non-numeric measurement', () => Response.json({ name: 'http.server.requests', measurements: [{ statistic: 'COUNT', value: 'many' }] })],
  ])('U-53-F1 rejects a metric body with %s as invalid-response', async (_name, answer) => {
    const { fetch } = recordingFetch(answer);

    expect(await readMetric(baseUrl, token, 'http.server.requests', { fetch })).toEqual({ state: 'invalid-response' });
  });
});
