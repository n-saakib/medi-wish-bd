// Ticket 53.T3: the Node consumer of the staff (Admin, Moderator) diagnostics `GET /actuator/health` and
// `GET /actuator/metrics/{name}`. Results are strict projections; the token and error details are never returned.

export type SignalError = 'unauthenticated' | 'forbidden' | 'not-found' | 'server-error' | 'unavailable' | 'invalid-response';
export type SignalResult<T> = { state: 'ok'; value: T } | { state: SignalError };

export type OldestOverdue = { due: string | null; expiredLease: string | null; queued: string | null };
export type Operations = {
  status: 'UNKNOWN' | 'UP' | 'DOWN';
  checkedAt: string | null;
  worker: 'RUNNING' | 'STALLED' | 'DISABLED' | 'NOT_STARTED' | null;
  lastPassAt: string | null;
  oldestOverdue: OldestOverdue | null;
  recentlyExhausted: number | null;
  activeAlerts: string[];
};
export type OperationalHealth = { status: 'UP' | 'DOWN' | 'OUT_OF_SERVICE'; operations: Operations };
/** `value` is `null` when the server reports `"NaN"` (a custom gauge before the worker's first pass or the first check). */
export type Metric = { name: string; measurements: { statistic: string; value: number | null }[] };

type ReadOptions = { fetch?: typeof globalThis.fetch; timeoutMs?: number };

const errorStates: Record<number, SignalError> = { 401: 'unauthenticated', 403: 'forbidden', 500: 'server-error' };
const workers = ['RUNNING', 'STALLED', 'DISABLED', 'NOT_STARTED'];

class InvalidResponse extends Error {}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new InvalidResponse();
  return value as Record<string, unknown>;
}

function textOrNull(value: unknown): string | null {
  if (value === null || typeof value === 'string') return value;
  throw new InvalidResponse();
}

/** GETs a protected route and hands a body with an accepted HTTP status to `project`; everything else is a bounded state. */
async function read<T>(url: URL, token: string, options: ReadOptions, accepted: number[],
  extraErrors: Record<number, SignalError>, project: (status: number, body: unknown) => T): Promise<SignalResult<T>> {
  const fetcher = options.fetch ?? globalThis.fetch;
  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
      cache: 'no-store',
      redirect: 'error',
    });
    const errorState = errorStates[response.status] ?? extraErrors[response.status];
    if (errorState) return { state: errorState };
    if (!accepted.includes(response.status)) return { state: 'invalid-response' };
    return { state: 'ok', value: project(response.status, await response.json()) };
  } catch (error) {
    return { state: error instanceof SyntaxError || error instanceof InvalidResponse ? 'invalid-response' : 'unavailable' };
  }
}

function projectOperations(value: unknown): Operations {
  const component = record(value);
  const status = component.status;
  if (status !== 'UNKNOWN' && status !== 'UP' && status !== 'DOWN') throw new InvalidResponse();
  if (component.details === undefined) {
    if (status !== 'UNKNOWN') throw new InvalidResponse();
    return { status, checkedAt: null, worker: null, lastPassAt: null, oldestOverdue: null, recentlyExhausted: null, activeAlerts: [] };
  }
  const details = record(component.details);
  if (typeof details.worker !== 'string' || !workers.includes(details.worker)) throw new InvalidResponse();
  if (typeof details.recentlyExhausted !== 'number') throw new InvalidResponse();
  const alerts = details.activeAlerts;
  if (!Array.isArray(alerts) || !alerts.every((alert) => typeof alert === 'string')) throw new InvalidResponse();
  const overdue = record(details.oldestOverdue);
  return {
    status,
    checkedAt: textOrNull(details.checkedAt),
    worker: details.worker as Operations['worker'],
    lastPassAt: textOrNull(details.lastPassAt),
    oldestOverdue: { due: textOrNull(overdue.due), expiredLease: textOrNull(overdue.expiredLease), queued: textOrNull(overdue.queued) },
    recentlyExhausted: details.recentlyExhausted,
    activeAlerts: [...(alerts as string[])],
  };
}

/** Reads the protected health; a `503` `DOWN`/`OUT_OF_SERVICE` body is data, not an error. */
export function readOperationalHealth(baseUrl: string, token: string, options: ReadOptions = {}): Promise<SignalResult<OperationalHealth>> {
  return read(new URL('/actuator/health', baseUrl), token, options, [200, 503], {}, (httpStatus, body) => {
    const health = record(body);
    const status = health.status;
    const agrees = httpStatus === 200 ? status === 'UP' : status === 'DOWN' || status === 'OUT_OF_SERVICE';
    if (!agrees) throw new InvalidResponse();
    return { status: status as OperationalHealth['status'], operations: projectOperations(record(health.components).operations) };
  });
}

/** Reads one named meter, keeping only its name and numeric measurements (`"NaN"` becomes `null`). */
export function readMetric(baseUrl: string, token: string, name: string, options: ReadOptions = {}): Promise<SignalResult<Metric>> {
  return read(new URL(`/actuator/metrics/${encodeURIComponent(name)}`, baseUrl), token, options, [200], { 404: 'not-found' }, (_status, body) => {
    const metric = record(body);
    if (metric.name !== name || !Array.isArray(metric.measurements)) throw new InvalidResponse();
    const measurements = metric.measurements.map((item: unknown) => {
      const measurement = record(item);
      if (typeof measurement.statistic !== 'string') throw new InvalidResponse();
      // Actuator's Jackson writes a NaN gauge as the string "NaN": no value yet, not a malformed body.
      if (measurement.value === 'NaN') return { statistic: measurement.statistic, value: null };
      if (typeof measurement.value !== 'number') throw new InvalidResponse();
      return { statistic: measurement.statistic, value: measurement.value };
    });
    return { name, measurements };
  });
}
