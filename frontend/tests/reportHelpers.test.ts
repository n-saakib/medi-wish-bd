import { execFileSync } from 'node:child_process';
import type { Page, Route } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import reportsContract from './fixtures/reportsContract.json';
import workQueuesContract from './fixtures/workQueuesContract.json';
import type { ApiSession } from './browser/apiSession';
import {
  ageBy, ageOrder, agedColumns, awaitDashboardSettled, captureWorkQueues, countWorkQueuesReads, expectParity,
  expectWorkQueues, failWorkQueuesReads, holdOlderRead, sameInstant, stubWorkQueues, syntheticWorkQueues, workQueuesApi,
  workQueuesKeyOrder, workQueuesRequestCounter, workQueuesRoute, type CounterTarget as WorkQueuesCounterTarget,
  type WorkQueuesBody,
} from './browser/dashboardSupport';
import {
  captureExports, countReportExports, countReportReads, expectedDelta, expectExportHeaders, expectNoneOf, expectReport,
  expectReportCsv, failExports, failReads, isReportExport, isReportRead, moveDeliveredTo, noDownload, parseReportCsv,
  reportCsvHeader, reportDelta, reportMoney, reportRequestCounter, reportRoutes, reportUnits, shiftOrderTo,
  type CounterTarget as ReportCounterTarget, type ReportBody,
} from './browser/reportsSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// Unit tests of the dashboard and report browser helpers: a shape check that accepted an aging array that does not sum or
// a net other than collected minus refunded, SQL that moved another Order, a settle wait that returned while a read was in
// flight, a counter that missed an aborted call or a file reader that accepted a second data row would let a real defect
// pass or hang a run. Each helper has its own top-level describe, so it can be deleted together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

// ───────────────────────────────────────────── One fake page ─────────────────────────────────────────────

type Handler = (...args: unknown[]) => void;
type RouteHandler = (route: Route) => Promise<unknown>;
type Locators = Record<string, (...args: unknown[]) => unknown>;

/** Locators that answer `count` and `getAttribute` from `state`, whatever chain of `getByRole`, `filter` and `locator` made them. */
type UiState = { refreshPresent: boolean; refreshBusy: boolean; loading: boolean; alert: boolean; refreshAlert: boolean };
function fakeLocator(path: string, state: UiState): unknown {
  return new Proxy({}, {
    get(_target, property) {
      if (property === '__path') return path;
      if (property === 'then') return undefined;
      if (property === 'count') {
        return async () => Number(path.includes('getByRole("button",{"name":"Refresh"') ? state.refreshPresent
          : path.includes('Loading dashboard') ? state.loading
            : path.includes('refresh') && path.includes('filter(') ? state.refreshAlert
              : path.endsWith('getByRole("alert")') ? state.alert : false);
      }
      if (property === 'getAttribute') {
        return async (name: string) => (name === 'aria-busy' && path.includes('"name":"Refresh"') && state.refreshBusy ? 'true' : null);
      }
      return (...args: unknown[]) => fakeLocator(`${path}/${String(property)}(${args.map((arg) =>
        (arg !== null && typeof arg === 'object' && '__path' in (arg as object) ? (arg as { __path: string }).__path
          : JSON.stringify(arg, (_key, value) => (value instanceof RegExp ? value.source : value)))).join(',')})`, state);
    },
    has: () => true,
  });
}

/**
 * One fake page for both helpers: `emit` calls what a capture or `noDownload` registered, `routes` records what a route
 * helper installed, and the locators answer from `state`.
 */
function fakePage(initial: Partial<UiState> = {}) {
  const listeners = new Map<string, Set<Handler>>();
  const routes: { matcher: (url: URL) => boolean; handler: RouteHandler }[] = [];
  const state: UiState = { refreshPresent: true, refreshBusy: false, loading: false, alert: false, refreshAlert: false, ...initial };
  const root = () => fakeLocator('page', state) as Locators;
  const unroute = vi.fn(async () => undefined);
  const page = {
    on: (event: string, listener: Handler) => { listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)); },
    off: (event: string, listener: Handler) => { listeners.get(event)?.delete(listener); },
    route: async (matcher: (url: URL) => boolean, handler: RouteHandler) => { routes.push({ matcher, handler }); },
    unroute,
    getByRole: (...args: unknown[]) => root().getByRole(...args),
    getByText: (...args: unknown[]) => root().getByText(...args),
    locator: (...args: unknown[]) => root().locator(...args),
  } as unknown as Page;
  return {
    page, routes, listeners, state, unroute,
    emit: (event: string, ...args: unknown[]) => { for (const listener of listeners.get(event) ?? []) listener(...args); },
  };
}

type Served = { status: number; text: string };
/** A route whose server answers come from `answers` in order; every call is recorded. */
function fakeRoute(answers: Served[], method = 'GET') {
  let index = 0;
  return {
    request: () => ({ method: () => method }),
    fetch: vi.fn(async () => {
      const answer = answers[Math.min(index, answers.length - 1)];
      index += 1;
      return { status: () => answer.status, text: async () => answer.text, tag: answer };
    }),
    fulfill: vi.fn<(options: Record<string, unknown>) => Promise<undefined>>(async () => undefined),
    fallback: vi.fn(async () => undefined),
    abort: vi.fn<(code: string) => Promise<undefined>>(async () => undefined),
  };
}
const served = (body: unknown, status = 200): Served => ({ status, text: JSON.stringify(body) });

/** A `fetch` for a request counter, recording nothing: `answer` says what the call gets. */
const counted = <T>(answer: (input: unknown) => Promise<unknown>) =>
  ({ fetch: (...args: unknown[]) => answer(args[0]) }) as unknown as T;

describe('dashboardSupport', () => {
  const contract = workQueuesContract;
  const populated = contract.success.populated as unknown as WorkQueuesBody;
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const changed = (change: (body: WorkQueuesBody) => void): WorkQueuesBody => { const body = copy(populated); change(body); return body; };
  const readUrl = `${apiUrl}${workQueuesRoute}`;
  const fakeResponse = (status: number, body: unknown = populated, url = readUrl, method = 'GET') => ({
    url: () => url, status: () => status, request: () => ({ method: () => method }),
    headers: () => ({ 'x-request-id': 'synthetic-id', 'cache-control': 'no-store' }), json: async () => body,
  });
  const olderBody = changed((body) => { body.queues[0].count = 1; body.queues[0].aging = [1, 0, 0]; });
  const newerBody = changed((body) => { body.queues[0].count = 2; body.queues[0].aging = [2, 0, 0]; });

  describe('U-48-H1 expectWorkQueues', () => {
    it('expectWorkQueues refuses one wrong value per check and accepts the contract examples', () => {
      for (const [name, body] of Object.entries(contract.success)) {
        expect(expectWorkQueues(body).queues, name).toHaveLength(10);
        expect(Object.keys(body), name).toEqual(workQueuesKeyOrder);
      }
      const cases: [string, (body: WorkQueuesBody) => void][] = [
        ['a missing queue', (body) => { body.queues.splice(2, 1); }],
        ['aging that does not sum to the count', (body) => { body.queues[0].aging = [11, 0, 0]; }],
        ['aging of two buckets', (body) => { body.queues[0].aging = [6, 6]; }],
        ['MESSAGES with aging', (body) => { body.queues[9].aging = [3, 0, 0]; }],
        ['MESSAGES with oldestSince', (body) => { body.queues[9].oldestSince = '2026-12-18T12:00:00Z'; }],
        ['oldestSince set for an empty queue', (body) => { body.queues[7].oldestSince = '2026-12-18T12:00:00Z'; }],
        ['oldestSince missing for a queue with a count', (body) => { body.queues[0].oldestSince = null; }],
        ['a malformed oldestSince', (body) => { body.queues[0].oldestSince = '2026-12-18 22:01:44'; }],
        ['a fractional count', (body) => { body.queues[0].count = 12.5; }],
        ['an id key on a queue', (body) => { Object.assign(body.queues[0], { id: 'x' }); }],
        ['an extra top-level key', (body) => { Object.assign(body, { generatedAt: body.asOf }); }],
        ['an asOf without Z', (body) => { body.asOf = '2026-12-19T04:41:07.123456'; }],
        ['an asOf with four fraction digits', (body) => { body.asOf = '2026-12-19T04:41:07.1234Z'; }],
        ['boundaries that do not increase', (body) => { body.agingBoundaryHours = [72, 24]; }],
        ['a zero boundary', (body) => { body.agingBoundaryHours = [0, 24]; }],
      ];
      for (const [what, change] of cases) expect(() => expectWorkQueues(changed(change)), what).toThrow();
    });

    // A test of its own: one test with every row runs near the 5 s limit.
    it('expectWorkQueues refuses one wrong delivery load value per check', () => {
      const cases: [string, (body: WorkQueuesBody) => void][] = [
        ['51 people', (body) => {
          body.deliveryLoad.people = Array.from({ length: 51 }, (_, index) => ({ username: `rider.${String(index).padStart(2, '0')}`, ready: 1, out: 0 }));
          body.deliveryLoad.totalPeople = 51;
        }],
        ['totalPeople below people.length', (body) => { body.deliveryLoad.totalPeople = 1; }],
        ['a person with nothing assigned', (body) => { body.deliveryLoad.people[1] = { username: 'rider.idle', ready: 0, out: 0 }; }],
        ['people ordered by increasing load', (body) => { body.deliveryLoad.people.reverse(); }],
        ['equal loads out of username order', (body) => {
          body.deliveryLoad.people = [{ username: 'rider.b', ready: 1, out: 0 }, { username: 'rider.a', ready: 0, out: 1 }];
        }],
        ['an empty username', (body) => { body.deliveryLoad.people[0].username = ''; }],
        ['a 51-character username', (body) => { body.deliveryLoad.people[0].username = 'u'.repeat(51); }],
        ['a person id key', (body) => { Object.assign(body.deliveryLoad.people[0], { id: 'x' }); }],
        ['an extra deliveryLoad key', (body) => { Object.assign(body.deliveryLoad, { eligible: 1 }); }],
      ];
      for (const [what, change] of cases) expect(() => expectWorkQueues(changed(change)), what).toThrow();
    });
  });

  describe('U-48-H1 pure helpers', () => {
    it('compares instants to the millisecond across fraction widths', () => {
      expect(sameInstant('2026-12-18T22:01:44.512Z', '2026-12-18T22:01:44.512345Z')).toBe(true);
      expect(sameInstant('2026-12-18T22:01:44Z', '2026-12-18T22:01:44.000000Z')).toBe(true);
      expect(sameInstant('2026-12-18T22:01:44.512Z', '2026-12-18T22:01:44.513Z')).toBe(false);
    });
  });

  describe('U-48-H1 ageBy, ageOrder and olderThanAll', () => {
    it('lists exactly the e2e plan 3.1 columns, all shifted by the same delta, and never the notification tables', () => {
      expect(agedColumns.map(({ table, columns }) => `${table}:${columns.join('+')}`)).toEqual([
        'order_status_changes:occurred_at', 'order_reviews:occurred_at', 'order_assignments:occurred_at', 'order_revisions:occurred_at',
        'cancellation_requests:requested_at', 'cancellation_request_notes:noted_at', 'refund_requests:requested_at+decided_at',
        'cod_collections:collected_at+recorded_at', 'refunds:recorded_at', 'orders:placed_at+dispatched_at',
      ]);
      vi.mocked(execFileSync).mockReturnValueOnce('1');
      ageBy(tracking, '2 days');
      const sql = sqlOf();
      for (const { table, columns } of agedColumns) {
        expect(sql, table).toContain(`UPDATE ${schema}.${table} x SET ${columns.map((column) => `${column} = x.${column} + d.delta`).join(', ')} FROM d`);
      }
      expect(sql.match(/\+ d\.delta/g)?.length, 'one shift per column').toBe(agedColumns.flatMap(({ columns }) => columns).length);
      expect(sql.match(/WHERE x\.(order_id|id) = d\.id/g)?.length, 'every update joins the one Order').toBe(agedColumns.length);
      expect(sql).not.toContain('outbox_events');
      expect(sql).not.toContain('notification_deliveries');
      expect(sql).not.toContain('voided_at');
      // One Order, selected once by its Tracking Number, moved back by the interval.
      expect(sql.split(`o.tracking_number = '${tracking}'`).length, 'one Order is selected, once').toBe(2);
      expect(sql).toContain('(-interval \'2 days\') AS delta');
      expect(sql.match(/interval '/g)?.length, 'the interval is written once').toBe(1);
    });

    it('ageBy and ageOrder refuse an interval with SQL before any SQL', () => {
      for (const [what, age] of [['an interval with SQL', '1 day\'; DROP TABLE orders;--'], ['a negative interval', '-1 days']]) {
        expect(() => ageBy(tracking, age), what).toThrow('age');
        expect(() => ageOrder(tracking, 'PLACED', age), what).toThrow('age');
      }
      expect(execFileSync).not.toHaveBeenCalled();
    });

    it('throws unless exactly one Order moved', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('0');
      expect(() => ageBy(tracking, '2 days')).toThrow('no single Order');
      vi.mocked(execFileSync).mockReturnValueOnce('0');
      expect(() => ageOrder(tracking, 'PLACED', '2 days')).toThrow('no single Order');
    });
  });

  describe('U-48-H1 request counter', () => {
    const route = 'https://api.example.test/api/staff/work-queues';

    it('counts a call that is aborted, one that never gets an answer and a 401 leg', async () => {
      const aborted = counted<WorkQueuesCounterTarget>(() => Promise.reject(new Error('aborted')));
      workQueuesRequestCounter(aborted);
      await expect(aborted.fetch(route)).rejects.toThrow('aborted');
      expect(aborted.__workQueueRequests).toBe(1);

      const unanswered = counted<WorkQueuesCounterTarget>(() => new Promise(() => undefined));
      workQueuesRequestCounter(unanswered);
      void unanswered.fetch(route);
      expect(unanswered.__workQueueRequests, 'counted synchronously, before any answer').toBe(1);

      const unauthorized = counted<WorkQueuesCounterTarget>(() => Promise.resolve({ status: 401 }));
      workQueuesRequestCounter(unauthorized);
      await unauthorized.fetch(route);
      await unauthorized.fetch(route);
      expect(unauthorized.__workQueueRequests, 'a 401 leg and its resend are two calls').toBe(2);

      // A new document starts at 0; a string, a URL and a Request are counted, other routes are not.
      const target = counted<WorkQueuesCounterTarget>(() => Promise.resolve({ status: 200 }));
      target.__workQueueRequests = 7;
      workQueuesRequestCounter(target);
      expect(target.__workQueueRequests).toBe(0);
      await target.fetch(route);
      await target.fetch(new URL(route));
      await target.fetch(new Request(route));
      expect(target.__workQueueRequests).toBe(3);
      await target.fetch('https://api.example.test/api/staff/reports/summary?period=TODAY');
      await target.fetch(new Request('https://api.example.test/api/staff/orders'));
      expect(target.__workQueueRequests).toBe(3);
    });
  });

  describe('U-48-H1 captureWorkQueues and countWorkQueuesReads', () => {
    it('records answers other than 401 and routed failures in order, and counts them', async () => {
      const { page, emit } = fakePage();
      const capture = captureWorkQueues(page);
      expect(countWorkQueuesReads(page)).toBe(0);
      emit('response', fakeResponse(401, contract.errors.unauthenticated.body));
      expect(countWorkQueuesReads(page), 'a 401 leg is not a logical read').toBe(0);
      emit('response', fakeResponse(200));
      emit('requestfailed', { url: () => readUrl, method: () => 'GET' });
      emit('response', fakeResponse(503, contract.errors.internal.body));
      expect(countWorkQueuesReads(page)).toBe(3);
      await capture.settled();
      expect(capture.entries.map((entry) => entry.status)).toEqual([200, 0, 503]);
      expect(capture.answers().map((entry) => entry.status)).toEqual([200, 503]);
      expect(capture.last()?.status, 'last() is the last 200, never a failure answer').toBe(200);
      expect(capture.last()?.body).toEqual(populated);
      expect(capture.entries[2].body, 'an error envelope is never kept as a body').toBeNull();
      expect(capture.entries[1].body).toBeNull();
      expect(capture.entries[0].body).toEqual(populated);
      expect(capture.entries[0].requestId).toBe('synthetic-id');

      // A failure answer is never last(), and other routes, methods and origins are not captured.
      const other = fakePage();
      const second = captureWorkQueues(other.page);
      other.emit('response', fakeResponse(500, contract.errors.internal.body));
      expect(second.last(), 'no 200 yet').toBeUndefined();
      const ignored = fakePage();
      captureWorkQueues(ignored.page);
      ignored.emit('response', fakeResponse(200, {}, `${apiUrl}/api/staff/orders`));
      ignored.emit('response', fakeResponse(200, {}, readUrl, 'POST'));
      ignored.emit('response', fakeResponse(200, {}, `https://elsewhere.example.test${workQueuesRoute}`));
      ignored.emit('requestfailed', { url: () => `${apiUrl}/api/staff/reports/summary`, method: () => 'GET' });
      expect(countWorkQueuesReads(ignored.page)).toBe(0);
    });
  });

  describe('U-48-H1 awaitDashboardSettled', () => {
    it('does not return while Refresh is aria-busy, then returns when it is not', async () => {
      const { page, state, emit } = fakePage({ refreshBusy: true });
      captureWorkQueues(page);
      emit('response', fakeResponse(200));
      let settled = false;
      const waiting = awaitDashboardSettled(page, 0, 2_000).then(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(settled, 'still busy').toBe(false);
      state.refreshBusy = false;
      await waiting;
      expect(settled).toBe(true);
      // Nor while the loading line shows.
      state.loading = true;
      await expect(awaitDashboardSettled(page, 0, 150)).rejects.toThrow('did not settle');
      state.loading = false;
      await expect(awaitDashboardSettled(page, 0, 500)).resolves.toBeUndefined();
    });

    it('does not return without a new answer, whatever is on screen', async () => {
      const { page, emit } = fakePage();
      captureWorkQueues(page);
      const since = countWorkQueuesReads(page);
      emit('response', fakeResponse(200));
      await expect(awaitDashboardSettled(page, since, 500), 'an answered read and an idle page').resolves.toBeUndefined();
      await expect(awaitDashboardSettled(page, 1, 150)).rejects.toThrow('did not settle');
      const leg = fakePage();
      captureWorkQueues(leg.page);
      leg.emit('response', fakeResponse(401, contract.errors.unauthenticated.body));
      await expect(awaitDashboardSettled(leg.page, 0, 150), 'a 401 leg').rejects.toThrow('did not settle');
    });

    it('does not return while a failure alert is still showing without a new captured answer', async () => {
      for (const alert of [{ alert: true }, { refreshAlert: true }]) {
        const { page, emit } = fakePage(alert);
        captureWorkQueues(page);
        emit('response', fakeResponse(503, contract.errors.internal.body));
        await expect(awaitDashboardSettled(page, 1, 150)).rejects.toThrow('did not settle');
      }
    });
  });

  describe('U-48-H1 holdOlderRead', () => {
    it('delivers the body fetched at hold time, not newer data, and only after release', async () => {
      const { page, routes } = fakePage();
      const held = await holdOlderRead(page);
      const route = fakeRoute([served(olderBody), served(newerBody)]);
      const handled = routes[0].handler(route as unknown as Route);
      await expect(held.fetched).resolves.toEqual(olderBody);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(route.fulfill, 'nothing is delivered before release').not.toHaveBeenCalled();
      expect(route.fetch).toHaveBeenCalledTimes(1);
      held.release();
      await handled;
      expect(route.fulfill).toHaveBeenCalledTimes(1);
      expect(route.fulfill.mock.calls[0][0]).toMatchObject({ body: JSON.stringify(olderBody) });
      expect(route.fetch, 'the server is not asked again').toHaveBeenCalledTimes(1);
    });
  });

  describe('U-48-H1 failWorkQueuesReads', () => {
    it('abort drops the connection and never answers a status', async () => {
      const { page, routes } = fakePage();
      await failWorkQueuesReads(page, 'abort', 1);
      const aborted = fakeRoute([served(populated)]);
      await routes[0].handler(aborted as unknown as Route);
      expect(aborted.abort).toHaveBeenCalledWith('failed');
      expect(aborted.fulfill).not.toHaveBeenCalled();
    });
  });

  describe('U-48-H1 stubWorkQueues', () => {
    it('answers a GET with the body as no-store JSON, and refuses to serve a body that fails the shape check', async () => {
      const { page, routes, unroute } = fakePage();
      const remove = await stubWorkQueues(page, olderBody);
      const route = fakeRoute([served(populated)]);
      await routes[0].handler(route as unknown as Route);
      expect(route.fulfill.mock.calls[0][0]).toMatchObject({
        status: 200, contentType: 'application/json', body: JSON.stringify(olderBody),
        headers: { 'Cache-Control': 'no-store', 'X-Request-ID': 'synthetic-work-queues' },
      });
      const post = fakeRoute([served(populated)], 'POST');
      await routes[0].handler(post as unknown as Route);
      expect(post.fallback).toHaveBeenCalledTimes(1);
      await remove();
      expect(unroute).toHaveBeenCalledTimes(1);

      const bad = fakePage();
      await stubWorkQueues(bad.page, () => changed((body) => { body.queues.pop(); }));
      await expect(bad.routes[0].handler(fakeRoute([served(populated)]) as unknown as Route)).rejects.toThrow();
    });
  });

  describe('U-48-H1 workQueuesApi and expectParity', () => {
    const apiResponse = (status: number, body: unknown,
      headers: Record<string, string> = { 'cache-control': 'no-store', 'x-request-id': 'req-1' }) =>
      ({ status: () => status, headers: () => headers, json: async () => body, text: async () => JSON.stringify(body) });

    it('read checks status, no-store, a request id and the body shape', async () => {
      const answer = (status: number, body: unknown, headers?: Record<string, string>) =>
        workQueuesApi({ call: async () => apiResponse(status, body, headers) } as unknown as ApiSession).read();
      await expect(answer(200, populated)).resolves.toEqual(populated);
      await expect(answer(403, contract.errors.denied.body)).rejects.toThrow();
      await expect(answer(200, populated, { 'x-request-id': 'req-1' })).rejects.toThrow();
      await expect(answer(200, populated, { 'cache-control': 'no-store' })).rejects.toThrow();
      await expect(answer(200, { ...populated, extra: 1 })).rejects.toThrow();
    });

    it('expectParity reads each queue by its filter, skips OUT_FOR_DELIVERY, and fails when a list total differs from the count', async () => {
      const asked: string[] = [];
      const session = (total: number) => ({ call: async (_method: string, path: string) => {
        asked.push(path);
        return apiResponse(200, { items: [], page: 0, size: 20, totalItems: total });
      } }) as unknown as ApiSession;
      await expect(expectParity(session(0), syntheticWorkQueues())).resolves.toBeUndefined();
      expect(asked).toEqual([
        '/api/staff/orders?status=PLACED&page=0', '/api/staff/orders?status=CONFIRMED&page=0',
        '/api/staff/orders?status=READY_FOR_DELIVERY&page=0', '/api/staff/orders?status=FAILED_DELIVERY&page=0',
        '/api/staff/orders?review=PENDING&page=0', '/api/staff/orders?collection=DUE&page=0',
        '/api/staff/orders?refund=PENDING&page=0', '/api/staff/orders?refund=APPROVED&page=0', '/api/staff/orders?messages=FAILED&page=0',
      ]);
      // The Out for delivery count has no list to compare with: only the other nine are read.
      await expect(expectParity(session(0), syntheticWorkQueues({ queues: { OUT_FOR_DELIVERY: { count: 4 } } }))).resolves.toBeUndefined();
      await expect(expectParity(session(0), syntheticWorkQueues({ queues: { MESSAGES: { count: 1 } } }))).rejects.toThrow();
    });
  });
});

describe('reportsSupport', () => {
  const contract = reportsContract;
  const sevenDays = contract.success.lastSevenDays;
  const csvText = contract.export.csv;
  const csvBytes = (text = csvText) => Buffer.from(text, 'utf8');
  const negativeNet: ReportBody = { ...contract.success.negativeNet };
  const generatedAt = Date.parse('2026-12-16T10:41:07+06:00');
  const row = () => parseReportCsv(csvBytes());

  describe('U-50-F5 fixture and expectReport', () => {
    it('expectReport refuses one wrong value per check and accepts the contract examples', () => {
      for (const [name, period] of [
        ['lastSevenDays', 'LAST_7_DAYS'], ['custom', 'CUSTOM'], ['zeroPeriod', 'LAST_30_DAYS'], ['negativeNet', 'TODAY'],
      ] as const) {
        expect(expectReport(contract.success[name], { period }).period, name).toBe(period);
      }
      const cases: [string, (body: Record<string, unknown>) => Record<string, unknown>][] = [
        ['a missing key', (body) => { const { refunded, ...rest } = body; void refunded; return rest; }],
        ['an extra key', (body) => ({ ...body, extra: 1 })],
        ['keys in another order', (body) => { const { period, ...rest } = body; return { ...rest, period }; }],
        ['a net that is not collected minus refunded', (body) => ({ ...body, netCollections: '39765.01' })],
        ['money at another scale', (body) => ({ ...body, collected: '41905.0' })],
        ['a negative collected', (body) => ({ ...body, collected: '-1.00', netCollections: '-2141.00' })],
        ['another timezone', (body) => ({ ...body, timezone: 'UTC' })],
        ['an asOf without Z', (body) => ({ ...body, asOf: '2026-12-16T04:41:07.123456' })],
        ['an asOf with 4 fraction digits', (body) => ({ ...body, asOf: '2026-12-16T04:41:07.1234Z' })],
        ['from after to', (body) => ({ ...body, from: '2026-12-17' })],
        ['another period echo', (body) => ({ ...body, period: 'TODAY' })],
        ['a fractional count', (body) => ({ ...body, ordersPlaced: 1.5 })],
      ];
      for (const [what, change] of cases) {
        expect(() => expectReport(change({ ...sevenDays }), { period: 'LAST_7_DAYS' }), what).toThrow();
      }
      // The date echo, when given.
      expect(() => expectReport(contract.success.custom, { period: 'CUSTOM', from: '2026-12-01', to: '2026-12-16' })).not.toThrow();
      expect(() => expectReport(contract.success.custom, { period: 'CUSTOM', from: '2026-12-02', to: '2026-12-16' })).toThrow();
    });
  });

  describe('U-50-F5 money and deltas', () => {
    it('subtracts figure by figure and derives the net', () => {
      const before = { ordersPlaced: 3, originalOrderValue: '100.00', collected: '50.00', refunded: '10.00', netCollections: '40.00' };
      const after = { ordersPlaced: 4, originalOrderValue: '1140.00', collected: '50.00', refunded: '1050.00', netCollections: '-1000.00' };
      expect(reportDelta(before, after)).toEqual({
        ordersPlaced: 1, originalOrderValue: '1040.00', collected: '0.00', refunded: '1040.00', netCollections: '-1040.00',
      });
      expect(expectedDelta({ orders: 1, original: '1040.00', refunded: '1040.00' })).toEqual(reportDelta(before, after));
      // Signed money in whole units, without floating point.
      expect(reportUnits('-1040.00')).toBe(-104000n);
      expect(reportMoney(-104000n)).toBe('-1040.00');
      expect(reportMoney(5n)).toBe('0.05');
      expect(reportMoney(reportUnits('99999999999.99'))).toBe('99999999999.99');
    });
  });

  describe('U-50-F5 shiftOrderTo and moveDeliveredTo', () => {
    it('move the history of one Order only, and throw when they moved none', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('1');
      shiftOrderTo(tracking, '2026-12-07T04:00:00Z');
      const sql = sqlOf();
      expect(sql.split(`tracking_number = '${tracking}'`).length, 'one Order is selected, once').toBe(2);
      expect(sql).toContain(`'2026-12-07T04:00:00Z'::timestamptz - placed_at`);
      for (const table of ['orders', 'order_status_changes', 'order_reviews', 'order_assignments', 'order_revisions',
        'cancellation_requests', 'cancellation_request_notes']) {
        expect(sql, table).toContain(`UPDATE ${schema}.${table} x`);
      }
      expect(sql).not.toContain('cod_collections');
      expect(sql).not.toContain('refunds');
      expect(sql.match(/WHERE x\.(order_id|id) = d\.id/g)?.length, 'every update joins the one Order').toBe(7);

      vi.mocked(execFileSync).mockReturnValueOnce('1');
      moveDeliveredTo(tracking, '2026-12-08T07:00:00Z');
      const delivered = sqlOf(1);
      expect(delivered).toContain(`UPDATE ${schema}.order_status_changes SET occurred_at = '2026-12-08T07:00:00Z'::timestamptz`);
      expect(delivered).toContain(`tracking_number = '${tracking}'`);
      expect(delivered).toContain(`to_status = 'DELIVERED'`);
      expect(delivered).not.toContain(`UPDATE ${schema}.orders`);

      vi.mocked(execFileSync).mockClear();
      expect(() => shiftOrderTo(tracking, '2026-12-07\'; DROP TABLE x;--')).toThrow('UTC instant');
      expect(() => shiftOrderTo(tracking, '2026-12-07T04:00:00+06:00')).toThrow('UTC instant');
      expect(() => moveDeliveredTo('nope', '2026-12-08T07:00:00Z')).toThrow('Tracking Number');
      expect(() => moveDeliveredTo(tracking, 'tomorrow')).toThrow('UTC instant');
      expect(execFileSync).not.toHaveBeenCalled();

      vi.mocked(execFileSync).mockReturnValueOnce('0');
      expect(() => shiftOrderTo(tracking, '2026-12-07T04:00:00Z')).toThrow('no single Order');
      vi.mocked(execFileSync).mockReturnValueOnce('0');
      expect(() => moveDeliveredTo(tracking, '2026-12-08T07:00:00Z')).toThrow('no single Delivered change');
    });
  });

  describe('U-50-F5 countReportReads', () => {
    it('counts answers with a status other than 401, from an offset', () => {
      const entries = [{ status: 401 }, { status: 200 }, { status: 503 }, { status: 401 }, { status: 200 }];
      for (const [name, count] of [['countReportReads', countReportReads], ['countReportExports', countReportExports]] as const) {
        expect(count(entries), name).toBe(3);
        expect(count(entries, 2), name).toBe(2);
        expect(count([{ status: 401 }]), name).toBe(0);
        expect(count([]), name).toBe(0);
      }
    });
  });

  describe('U-50-F5 request counter', () => {
    const route = 'https://api.example.test/api/staff/reports/summary?period=TODAY';

    it('counts a call that is aborted, one that never gets an answer and a 401 leg', async () => {
      const aborted = counted<ReportCounterTarget>(() => Promise.reject(new Error('aborted')));
      reportRequestCounter(aborted);
      await expect(aborted.fetch(route)).rejects.toThrow('aborted');
      expect(aborted.__reportRequests).toBe(1);

      const unanswered = counted<ReportCounterTarget>(() => new Promise(() => undefined));
      reportRequestCounter(unanswered);
      void unanswered.fetch(route);
      expect(unanswered.__reportRequests, 'counted synchronously, before any answer').toBe(1);

      const unauthorized = counted<ReportCounterTarget>(() => Promise.resolve({ status: 401 }));
      reportRequestCounter(unauthorized);
      await unauthorized.fetch(route);
      await unauthorized.fetch(route);
      expect(unauthorized.__reportRequests, 'a 401 leg and its resend are two calls').toBe(2);

      // A string, a URL and a Request are counted, other routes are not.
      const target = counted<ReportCounterTarget>(() => Promise.resolve({ status: 200 }));
      reportRequestCounter(target);
      await target.fetch(route);
      await target.fetch(new URL(route));
      await target.fetch(new Request(route));
      expect(target.__reportRequests).toBe(3);
      await target.fetch('https://api.example.test/api/staff/orders?page=0');
      await target.fetch(new Request('https://api.example.test/api/staff/orders'));
      expect(target.__reportRequests).toBe(3);
    });
  });

  describe('U-51-F5 export contract and fixture', () => {
    it('names the export route and keeps the summary reads separate from it', () => {
      expect(reportRoutes.export).toBe('/api/staff/reports/summary/export');
      expect(contract.export.route).toBe(reportRoutes.export);
      expect(isReportExport(new URL(`${apiUrl}${reportRoutes.export}?period=TODAY`), 'GET')).toBe(true);
      expect(isReportExport(new URL(`${apiUrl}${reportRoutes.export}?period=TODAY`), 'OPTIONS'), 'never the preflight').toBe(false);
      expect(isReportExport(new URL(`${apiUrl}${reportRoutes.summary}?period=TODAY`), 'GET')).toBe(false);
      expect(isReportExport(new URL(`https://other.example.test${reportRoutes.export}`), 'GET')).toBe(false);
      expect(isReportRead(new URL(`${apiUrl}${reportRoutes.export}`), 'GET'), 'an export is not a summary read').toBe(false);
    });
  });

  describe('U-51-F5 parseReportCsv', () => {
    it('refuses one wrong file per check and accepts the example', () => {
      expect(Object.keys(row())).toEqual([...reportCsvHeader]);
      expect(row()).toEqual({
        period: 'TODAY', from: '2026-12-16', to: '2026-12-16', timezone: 'Asia/Dhaka',
        generatedAt: '2026-12-16T10:41:07+06:00', dataAsOf: '2026-12-16T10:41:07+06:00', ordersPlaced: '0',
        originalOrderValue: '0.00', collected: '0.00', refunded: '1040.00', netCollections: '-1040.00',
      });
      const cases: [string, (text: string) => string][] = [
        ['a missing BOM', (text) => text.slice(1)],
        ['LF-only records', (text) => text.replaceAll('\r\n', '\n')],
        ['a missing data row', (text) => text.slice(0, text.indexOf('\r\n') + 2)],
        ['a second data row', (text) => `${text}${text.slice(text.indexOf('\r\n') + 2)}`],
        ['a changed header', (text) => text.replace('netCollections', 'net')],
        ['a data row of another length', (text) => text.replace('-1040.00', '-1040.00,extra')],
        ['no content after the BOM', () => '\uFEFF'],
      ];
      for (const [what, change] of cases) expect(() => parseReportCsv(csvBytes(change(csvText))), what).toThrow();
    });
  });

  describe('U-51-F5 expectReportCsv', () => {
    it('refuses a file that differs from its summary in any one field', () => {
      const window = { from: generatedAt - 500, to: generatedAt + 500 };
      expect(() => expectReportCsv(row(), negativeNet, { window, changedAt: generatedAt - 2000 })).not.toThrow();
      expect(() => expectReportCsv(row(), negativeNet)).not.toThrow();
      for (const [what, change] of [
        ['another figure', { ordersPlaced: 1 }], ['a net with the wrong sign', { netCollections: '1040.00' }],
        ['another period', { period: 'LAST_7_DAYS' }], ['another from', { from: '2026-12-15' }], ['another to', { to: '2026-12-17' }],
      ] as const) {
        expect(() => expectReportCsv(row(), { ...negativeNet, ...change }), what).toThrow();
      }
      expect(() => expectReportCsv({ ...row(), netCollections: '-1040.01' }, { ...negativeNet, netCollections: '-1040.01' }),
        'its own net').toThrow();
      for (const [what, change] of [
        ['another timezone', { timezone: 'UTC' }], ['a generatedAt in Z form', { generatedAt: '2026-12-16T04:41:07Z' }],
        ['a dataAsOf with a fraction', { dataAsOf: '2026-12-16T10:41:07.123+06:00' }],
        ['a dataAsOf without seconds', { dataAsOf: '2026-12-16T10:41+06:00' }],
      ] as const) {
        expect(() => expectReportCsv({ ...row(), ...change }, negativeNet), what).toThrow();
      }
    });

    it('applies the window with 1 s skew, dataAsOf <= generatedAt + 1 s and the last change floored to seconds', () => {
      expect(() => expectReportCsv(row(), negativeNet, { window: { from: generatedAt + 900, to: generatedAt + 2000 } })).not.toThrow();
      expect(() => expectReportCsv(row(), negativeNet, { window: { from: generatedAt + 1500, to: generatedAt + 3000 } })).toThrow();
      expect(() => expectReportCsv(row(), negativeNet, { window: { from: generatedAt - 3000, to: generatedAt - 1500 } })).toThrow();
      expect(() => expectReportCsv({ ...row(), dataAsOf: '2026-12-16T10:41:09+06:00' }, negativeNet)).toThrow();
      expect(() => expectReportCsv(row(), negativeNet, { changedAt: generatedAt + 900 })).not.toThrow();
      expect(() => expectReportCsv(row(), negativeNet, { changedAt: generatedAt + 3000 })).toThrow();
    });
  });

  describe('U-51-F5 expectExportHeaders', () => {
    it('refuses one wrong header per check and accepts an export', () => {
      const bytes = csvBytes();
      const headers = {
        'content-type': 'text/csv; charset=UTF-8', 'content-disposition': `attachment; filename="${contract.export.fileName}"`,
        'content-length': String(bytes.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'x-request-id': '4f1c2a9e-7b3d-4e58-9a61-0c2d8b7e5f17',
      };
      expect(expectExportHeaders(headers, bytes)).toBe(contract.export.fileName);
      expect(expectExportHeaders({ ...headers, 'content-type': 'TEXT/CSV;charset=utf-8' }, bytes), 'Tomcat may drop the space').toBe(
        contract.export.fileName);
      for (const [what, change] of [
        ['another type', { 'content-type': 'application/json' }],
        ['an inline file', { 'content-disposition': `inline; filename="${contract.export.fileName}"` }],
        ['another file name', { 'content-disposition': 'attachment; filename="report.csv"' }],
        ['a wrong length', { 'content-length': '5' }], ['a cached answer', { 'cache-control': 'max-age=60' }],
        ['no nosniff', { 'x-content-type-options': '' }], ['no request id', { 'x-request-id': '' }],
      ] as const) {
        expect(() => expectExportHeaders({ ...headers, ...change }, bytes), what).toThrow();
      }
      const big = Buffer.alloc(1024, 'a');
      expect(() => expectExportHeaders({ ...headers, 'content-length': '1024' }, big), 'a body of 1 KB').toThrow();
    });
  });

  describe('U-51-F5 noDownload', () => {
    it('fails when a download starts before the signal, and still removes its listener', async () => {
      const { page, emit, listeners } = fakePage();
      await expect(noDownload(page, async () => emit('download', {}), async () => undefined)).rejects.toThrow('no file');
      expect(listeners.get('download')?.size ?? 0).toBe(0);
      // With no download it runs the action, then the signal, passes and removes its listener.
      const quiet = fakePage();
      const order: string[] = [];
      await noDownload(quiet.page, async () => { order.push('action'); }, async () => { order.push('settled'); });
      expect(order).toEqual(['action', 'settled']);
      expect(quiet.listeners.get('download')?.size ?? 0).toBe(0);
    });

    it('reads the count only after the signal resolved, so a late download still fails', async () => {
      const { page, emit } = fakePage();
      await expect(noDownload(page, async () => undefined, async () => { emit('download', {}); })).rejects.toThrow('no file');
    });
  });

  describe('U-51-F5 failExports', () => {
    it('abort drops the connection and never answers a status', async () => {
      for (const [name, fail] of [['failExports', failExports], ['failReads', failReads]] as const) {
        const { page, routes } = fakePage();
        await fail(page, 'abort');
        const route = fakeRoute([served({})]);
        await routes[0].handler(route as unknown as Route);
        expect(route.abort, name).toHaveBeenCalledWith('failed');
        expect(route.fulfill, name).not.toHaveBeenCalled();
      }
    });
  });

  describe('U-51-F5 captureExports', () => {
    const answer = (path: string, status: number, method = 'GET', headers: Record<string, string> = {}) => ({
      url: () => `${apiUrl}${path}`, status: () => status, headers: () => headers, request: () => ({ method: () => method }),
    });

    it('records export answers (a 401 leg included) and no summary read or preflight', () => {
      const { page, emit } = fakePage();
      const capture = captureExports(page);
      emit('response', answer(`${reportRoutes.export}?period=TODAY`, 401));
      emit('response', answer(`${reportRoutes.export}?period=TODAY`, 200, 'GET', { 'x-request-id': 'r1', 'content-type': 'text/csv' }));
      emit('response', answer(`${reportRoutes.summary}?period=TODAY`, 200));
      emit('response', answer(`${reportRoutes.export}?period=TODAY`, 204, 'OPTIONS'));
      emit('response', { ...answer(`${reportRoutes.export}?period=TODAY`, 500), url: () => `https://other.example.test${reportRoutes.export}` });
      expect(capture.entries.map((entry) => entry.status)).toEqual([401, 200]);
      expect(capture.entries[1]).toMatchObject({ query: '?period=TODAY', requestId: 'r1', contentType: 'text/csv' });
      expect(capture.answered().map((entry) => entry.status)).toEqual([200]);
      expect(capture.last()?.status).toBe(200);
      expect(countReportExports(capture.entries)).toBe(1);
    });
  });

  describe('U-51-F5 expectNoneOf', () => {
    it('finds a value raw, URL-encoded and plus-encoded, and passes on a clean text', () => {
      expect(() => expectNoneOf(csvText, ['Quillfeather Lane 91', 'MW-7K3Q-92XD'], 'the file')).not.toThrow();
      expect(() => expectNoneOf('x Quillfeather Lane 91 y', ['Quillfeather Lane 91'], 'the file')).toThrow();
      expect(() => expectNoneOf('x Quillfeather%20Lane%2091 y', ['Quillfeather Lane 91'], 'the file')).toThrow();
      expect(() => expectNoneOf('x Quillfeather+Lane+91 y', ['Quillfeather Lane 91'], 'the file')).toThrow();
    });
  });
});
