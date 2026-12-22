import { describe, expect, it } from 'vitest';
import { probeHealth, waitForHealth } from '../src/lib/health.ts';

describe('public health probe', () => {
  it('reports a live and ready API using only its public statuses', async () => {
    const result = await probeHealth('http://localhost:8080', {
      fetch: async () => Response.json({ status: 'UP' }),
    });

    expect(result).toEqual({ liveness: 'up', readiness: 'up' });
  });

  it('distinguishes a live process from an unavailable database', async () => {
    const result = await probeHealth('http://localhost:8080', {
      fetch: async (input) => String(input).endsWith('/liveness')
        ? Response.json({ status: 'UP' })
        : Response.json({ status: 'DOWN' }, { status: 503 }),
    });
    expect(result).toEqual({ liveness: 'up', readiness: 'down' });
  });

  it('returns a safe unavailable state when the connection fails', async () => {
    const result = await probeHealth('http://localhost:8080', {
      fetch: async () => { throw new Error('internal connection error with sensitive details'); },
    });
    expect(result).toEqual({ liveness: 'unavailable', readiness: 'unavailable' });
  });

  it('bounds slow health checks instead of leaving the caller waiting', async () => {
    const result = await probeHealth('http://localhost:8080', {
      timeoutMs: 20,
      fetch: async (_input, init) => new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(Response.json({ status: 'UP' })), 100);
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('timeout')); });
      }),
    });
    expect(result).toEqual({ liveness: 'unavailable', readiness: 'unavailable' });
  });

  it.each([
    ['invalid JSON', () => new Response('internal server detail', { status: 200 })],
    ['wrong HTTP status', () => Response.json({ status: 'UP' }, { status: 503 })],
    ['unknown status', () => Response.json({ status: 'UNKNOWN' })],
    ['unexpected diagnostic fields', () => Response.json({ status: 'UP', components: { db: 'private data' } })],
  ])('rejects %s without copying response details', async (_name, response) => {
    const result = await probeHealth('http://localhost:8080', { fetch: async () => response() });
    expect(result).toEqual({ liveness: 'invalid-response', readiness: 'invalid-response' });
  });
});

it('waitForHealth returns immediately when both health groups are up', async () => {
  let elapsed = 0;
  const result = await waitForHealth('http://localhost:8080', {
    timeoutMs: 3000,
    intervalMs: 1000,
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms; },
    probe: async () => ({ liveness: 'up', readiness: 'up' }),
  });
  expect(result).toEqual({ liveness: 'up', readiness: 'up' });
  expect(elapsed).toBe(0);
});
it('waitForHealth retries readiness until healthy and reports only state changes', async () => {
  let elapsed = 0;
  const changes: unknown[] = [];
  const result = await waitForHealth('http://localhost:8080', {
    timeoutMs: 3000,
    intervalMs: 1000,
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms; },
    probe: async () => ({ liveness: 'up', readiness: elapsed < 2000 ? 'down' : 'up' }),
    onChange: (state) => changes.push(state),
  });
  expect(result).toEqual({ liveness: 'up', readiness: 'up' });
  expect(elapsed).toBe(2000);
  expect(changes).toEqual([
    { liveness: 'up', readiness: 'down' },
    { liveness: 'up', readiness: 'up' },
  ]);
});
it('waitForHealth bounds requests and sleep by the remaining deadline', async () => {
  let elapsed = 0;
  const budgets: number[] = [];
  const result = await waitForHealth('http://localhost:8080', {
    timeoutMs: 1500,
    intervalMs: 1000,
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms; },
    probe: async (_url, options) => {
      budgets.push(options.timeoutMs!);
      elapsed += 600;
      return { liveness: 'unavailable', readiness: 'unavailable' };
    },
  });
  expect(result).toEqual({ liveness: 'unavailable', readiness: 'unavailable' });
  expect(elapsed).toBe(1500);
  expect(budgets).toEqual([1500]);
});
it('waitForHealth does not start a last probe too short to answer when its timer fires early', async () => {
  let elapsed = 0;
  const budgets: number[] = [];
  const result = await waitForHealth('http://localhost:8080', {
    timeoutMs: 2000,
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms - 1; },
    probe: async (_url, options) => {
      budgets.push(options.timeoutMs!);
      elapsed += 10;
      return { liveness: 'invalid-response', readiness: 'invalid-response' };
    },
  });
  expect(result).toEqual({ liveness: 'invalid-response', readiness: 'invalid-response' });
  expect(budgets).toEqual([2000, 991]);
});
it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])('waitForHealth rejects an invalid timeout %s', async (timeoutMs) => {
  await expect(waitForHealth('http://localhost:8080', { timeoutMs })).rejects.toThrow(RangeError);
});

it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])('waitForHealth rejects an invalid retry interval %s', async (intervalMs) => {
  await expect(waitForHealth('http://localhost:8080', { timeoutMs: 1000, intervalMs })).rejects.toThrow(RangeError);
});
it('waitForHealth treats a probe rejection as unavailable without exposing its reason', async () => {
  let elapsed = 0;
  const changes: unknown[] = [];
  const result = await waitForHealth('http://synthetic-user:synthetic-secret@localhost:8080', {
    timeoutMs: 1000,
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms; },
    probe: async () => { throw new Error('Synthetic backend credential or body'); },
    onChange: (state) => changes.push(state),
  });
  expect(result).toEqual({ liveness: 'unavailable', readiness: 'unavailable' });
  expect(changes).toEqual([{ liveness: 'unavailable', readiness: 'unavailable' }]);
  expect(elapsed).toBe(1000);
});
it('waitForHealth stops when a failed probe consumes the remaining budget', async () => {
  let elapsed = 0;
  const budgets: number[] = [];
  const result = await waitForHealth('http://localhost:8080', {
    timeoutMs: 2500,
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms; },
    probe: async (_url, options) => {
      budgets.push(options.timeoutMs!);
      elapsed += budgets.length === 1 ? 600 : 900;
      return { liveness: 'up', readiness: 'invalid-response' };
    },
  });
  expect(result).toEqual({ liveness: 'up', readiness: 'invalid-response' });
  expect(elapsed).toBe(2500);
  expect(budgets).toEqual([2500, 900]);
});
