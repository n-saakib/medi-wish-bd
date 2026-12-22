export type HealthState = 'up' | 'down' | 'unavailable' | 'invalid-response';
export type HealthResult = { liveness: HealthState; readiness: HealthState };
type ProbeOptions = { fetch?: typeof globalThis.fetch; timeoutMs?: number };

export async function probeHealth(baseUrl: string, options: ProbeOptions = {}): Promise<HealthResult> {
  const fetcher = options.fetch ?? globalThis.fetch;
  async function check(group: 'liveness' | 'readiness'): Promise<HealthState> {
    try {
      const response = await fetcher(new URL(`/actuator/health/${group}`, baseUrl), {
        signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
        cache: 'no-store',
        redirect: 'error',
      });
      const body: unknown = await response.json();
      if (body !== null && typeof body === 'object' && Object.keys(body).length === 1 && 'status' in body) {
        if (response.status === 200 && body.status === 'UP') return 'up';
        if (response.status === 503 && (body.status === 'DOWN' || body.status === 'OUT_OF_SERVICE')) return 'down';
      }
      return 'invalid-response';
    } catch (error) {
      return error instanceof SyntaxError ? 'invalid-response' : 'unavailable';
    }
  }
  const [liveness, readiness] = await Promise.all([check('liveness'), check('readiness')]);
  return { liveness, readiness };
}

type WaitOptions = {
  timeoutMs: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  probe?: (baseUrl: string, options: ProbeOptions) => Promise<HealthResult>;
  onChange?: (result: HealthResult) => void;
};

/** A probe given less than this can only time out, and would report a healthy-looking endpoint as unavailable. */
const MIN_PROBE_MS = 100;

export async function waitForHealth(baseUrl: string, options: WaitOptions): Promise<HealthResult> {
  const intervalMs = options.intervalMs ?? 1000;
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0
    || !Number.isInteger(intervalMs) || intervalMs <= 0) {
    throw new RangeError('Health wait durations must be positive integer milliseconds.');
  }
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const probe = options.probe ?? probeHealth;
  const deadline = now() + options.timeoutMs;
  let previous: HealthResult | undefined;
  while (true) {
    let result: HealthResult;
    try {
      result = await probe(baseUrl, { timeoutMs: Math.max(1, Math.min(3000, deadline - now())) });
    } catch {
      result = { liveness: 'unavailable', readiness: 'unavailable' };
    }
    if (result.liveness !== previous?.liveness || result.readiness !== previous?.readiness) {
      options.onChange?.(result);
    }
    if (result.liveness === 'up' && result.readiness === 'up') return result;
    if (now() >= deadline) return result;
    previous = result;
    await sleep(Math.min(intervalMs, deadline - now()));
    // A timer can fire a millisecond early (it counts from a cached loop time), which would start a last probe with a
    // 1 ms budget; that always times out and replaces the last real observation with 'unavailable'.
    if (deadline - now() < MIN_PROBE_MS) return result;
  }
}
