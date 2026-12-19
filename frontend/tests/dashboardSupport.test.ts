import { execFileSync } from 'node:child_process';
import type { Page, Route } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import contract from './fixtures/workQueuesContract.json';
import {
  ageBy, ageOrder, agedColumns, closeOut, fiftiethLoad, agedQueues, ageText, awaitDashboardSettled, bucketLabels, bucketOf, captureWorkQueues,
  countWorkQueuesReads, dashboardCopy, deliveryLoadKeys, entryOf, expectParity, expectWorkQueues, failWorkQueuesReads,
  holdOlderRead, listFilterFor, loadOf, olderThanAll, oldestText, queueDelta, queueHrefFor, queueNames, queueTabFor,
  sameInstant, stubWorkQueues, syntheticWorkQueues, workQueuesApi, workQueuesKeyOrder, workQueuesRequestCounter,
  workQueuesRoute, type CounterTarget, type WorkQueuesBody,
} from './browser/dashboardSupport';
import type { ApiSession } from './browser/apiSession';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 48 browser specs trust these helpers to say what a work-queue body must look like, to age one Order by SQL, to
// settle on a read, to hold or fail one and to count the requests the page makes: a shape check that accepted an aging array that
// does not sum, SQL that moved another Order or touched the notification tables, a settle wait that returned while a read was in
// flight or a counter that missed an aborted call would let a real defect pass or hang a run.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const populated = contract.success.populated as unknown as WorkQueuesBody;
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const changed = (change: (body: WorkQueuesBody) => void): WorkQueuesBody => { const body = copy(populated); change(body); return body; };

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('U-48-H1 contract and names', () => {
  it('names the route and the ten queues, and maps each to a tab and a list filter', () => {
    expect(workQueuesRoute).toBe('/api/staff/work-queues');
    expect(queueNames).toEqual(contract.requests.queues);
    expect(agedQueues).toHaveLength(9);
    expect(agedQueues).not.toContain('MESSAGES');
    for (const queue of queueNames) {
      expect(queueTabFor(queue)).toBe(queue === 'OUT_FOR_DELIVERY' ? null : queue);
      expect(listFilterFor(queue)).toBe(queue === 'OUT_FOR_DELIVERY' ? null : queue);
      expect(queueHrefFor(queue)).toBe(contract.requests.tabs[queue]);
    }
  });

  it('fills the copy templates', () => {
    expect(dashboardCopy.loadSummary(1)).toBe('Delivery load (1 person)');
    expect(dashboardCopy.loadSummary(0)).toBe('Delivery load (0 people)');
    expect(dashboardCopy.loadSummary(3)).toBe('Delivery load (3 people)');
    expect(dashboardCopy.loadTruncated(61)).toBe('Showing the 50 busiest of 61.');
    expect(dashboardCopy.refreshFailed('19 Dec 2026, 10:41 am')).toBe('Couldn\'t refresh. Showing data from 19 Dec 2026, 10:41 am.');
    expect(dashboardCopy.oldest('2 d 4 h')).toBe('Oldest 2 d 4 h');
    expect(dashboardCopy.updated('2026-12-19T04:41:07Z')).toMatch(/^Updated 19 Dec 2026, /);
    expect(Object.keys(dashboardCopy.tiles)).toEqual([...queueNames]);
  });
});

describe('U-48-H1 expectWorkQueues', () => {
  it.each(Object.entries(contract.success))('accepts the %s example', (_name, body) => {
    expect(expectWorkQueues(body).queues).toHaveLength(10);
    expect(Object.keys(body)).toEqual(workQueuesKeyOrder);
  });

  it('accepts asOf with no, three, six and nine fraction digits', () => {
    for (const asOf of ['2026-12-19T04:41:07Z', '2026-12-19T04:41:07.123Z', '2026-12-19T04:41:07.123456Z', '2026-12-19T04:41:07.123456789Z']) {
      expect(() => expectWorkQueues({ ...populated, asOf })).not.toThrow();
    }
  });

  it.each([
    ['a missing queue', (body: WorkQueuesBody) => { body.queues.splice(2, 1); }],
    ['an extra queue', (body: WorkQueuesBody) => { body.queues.push({ queue: 'PLACED', count: 0, oldestSince: null, aging: [0, 0, 0] }); }],
    ['a reordered queue', (body: WorkQueuesBody) => { [body.queues[0], body.queues[1]] = [body.queues[1], body.queues[0]]; }],
    ['an unknown queue', (body: WorkQueuesBody) => { (body.queues[0] as { queue: string }).queue = 'DELIVERED'; }],
    ['aging that does not sum to the count', (body: WorkQueuesBody) => { body.queues[0].aging = [11, 0, 0]; }],
    ['aging of two buckets', (body: WorkQueuesBody) => { body.queues[0].aging = [6, 6]; }],
    ['MESSAGES with aging', (body: WorkQueuesBody) => { body.queues[9].aging = [3, 0, 0]; }],
    ['MESSAGES with oldestSince', (body: WorkQueuesBody) => { body.queues[9].oldestSince = '2026-12-18T12:00:00Z'; }],
    ['oldestSince set for an empty queue', (body: WorkQueuesBody) => { body.queues[7].oldestSince = '2026-12-18T12:00:00Z'; }],
    ['oldestSince missing for a queue with a count', (body: WorkQueuesBody) => { body.queues[0].oldestSince = null; }],
    ['a malformed oldestSince', (body: WorkQueuesBody) => { body.queues[0].oldestSince = '2026-12-18 22:01:44'; }],
    ['a fractional count', (body: WorkQueuesBody) => { body.queues[0].count = 12.5; }],
    ['a Tracking-Number-shaped key on a queue', (body: WorkQueuesBody) => { Object.assign(body.queues[0], { 'MW-7K3Q-92XD': 1 }); }],
    ['an id key on a queue', (body: WorkQueuesBody) => { Object.assign(body.queues[0], { id: 'x' }); }],
    ['an extra top-level key', (body: WorkQueuesBody) => { Object.assign(body, { generatedAt: body.asOf }); }],
    ['an asOf without Z', (body: WorkQueuesBody) => { body.asOf = '2026-12-19T04:41:07.123456'; }],
    ['an asOf with four fraction digits', (body: WorkQueuesBody) => { body.asOf = '2026-12-19T04:41:07.1234Z'; }],
    ['boundaries that do not increase', (body: WorkQueuesBody) => { body.agingBoundaryHours = [72, 24]; }],
    ['a zero boundary', (body: WorkQueuesBody) => { body.agingBoundaryHours = [0, 24]; }],
    ['51 people', (body: WorkQueuesBody) => {
      body.deliveryLoad.people = Array.from({ length: 51 }, (_, index) => ({ username: `rider.${String(index).padStart(2, '0')}`, ready: 1, out: 0 }));
      body.deliveryLoad.totalPeople = 51;
    }],
    ['totalPeople below people.length', (body: WorkQueuesBody) => { body.deliveryLoad.totalPeople = 1; }],
    ['a person with nothing assigned', (body: WorkQueuesBody) => { body.deliveryLoad.people[1] = { username: 'rider.idle', ready: 0, out: 0 }; }],
    ['people ordered by increasing load', (body: WorkQueuesBody) => { body.deliveryLoad.people.reverse(); }],
    ['equal loads out of username order', (body: WorkQueuesBody) => {
      body.deliveryLoad.people = [{ username: 'rider.b', ready: 1, out: 0 }, { username: 'rider.a', ready: 0, out: 1 }];
    }],
    ['an empty username', (body: WorkQueuesBody) => { body.deliveryLoad.people[0].username = ''; }],
    ['a 51-character username', (body: WorkQueuesBody) => { body.deliveryLoad.people[0].username = 'u'.repeat(51); }],
    ['a person id key', (body: WorkQueuesBody) => { Object.assign(body.deliveryLoad.people[0], { id: 'x' }); }],
    ['an extra deliveryLoad key', (body: WorkQueuesBody) => { Object.assign(body.deliveryLoad, { eligible: 1 }); }],
  ])('refuses %s', (_name, change) => {
    expect(() => expectWorkQueues(changed(change))).toThrow();
  });

  it('refuses keys in another order', () => {
    expect(() => expectWorkQueues(Object.fromEntries(Object.entries(populated).reverse()))).toThrow();
    expect(() => expectWorkQueues({ ...populated, queues: populated.queues.map((entry) => Object.fromEntries(Object.entries(entry).reverse())) })).toThrow();
  });

  it('refuses a non-object body', () => {
    for (const body of [null, 'text', 12, [], [populated]]) expect(() => expectWorkQueues(body)).toThrow();
  });

  it('accepts 50 people, equal loads in code-point order (upper case first) and a 50-character username', () => {
    const body = changed((value) => {
      value.deliveryLoad.people = [{ username: 'u'.repeat(50), ready: 2, out: 0 }, { username: 'rider.B', ready: 1, out: 0 },
        { username: 'rider.a', ready: 0, out: 1 }];
      value.deliveryLoad.totalPeople = 3;
    });
    expect(() => expectWorkQueues(body)).not.toThrow();
    const fifty = changed((value) => {
      value.deliveryLoad.people = Array.from({ length: 50 }, (_, index) => ({ username: `rider.${String(index).padStart(2, '0')}`, ready: 1, out: 0 }));
      value.deliveryLoad.totalPeople = 61;
    });
    expect(() => expectWorkQueues(fifty)).not.toThrow();
    expect(deliveryLoadKeys).toEqual(['people', 'totalPeople']);
  });

  it('keeps the error examples as bounded envelopes', () => {
    for (const [status, example] of [[400, contract.errors.badRequest], [401, contract.errors.unauthenticated],
      [403, contract.errors.denied], [500, contract.errors.internal]] as const) {
      expect(example.status).toBe(status);
      expect(Object.keys(example.body)).toEqual(['code', 'message', 'requestId']);
    }
  });
});

describe('U-48-H1 pure helpers', () => {
  it.each([
    [0, 'under 1 min'], [59, 'under 1 min'], [60, '1 min'], [3_599, '59 min'], [3_600, '1 h'], [86_399, '23 h'],
    [86_400, '1 d 0 h'], [2 * 86_400 + 4 * 3_600, '2 d 4 h'], [400 * 86_400, '400 d 0 h'], [400 * 86_400 + 3 * 3_600 + 59, '400 d 3 h'],
    [-5, 'under 1 min'], [-86_400, 'under 1 min'], [0.4, 'under 1 min'],
  ])('writes an age of %s s as "%s"', (seconds, text) => {
    expect(ageText(seconds)).toBe(text);
  });

  it('writes the oldest text from asOf minus oldestSince, never a device clock', () => {
    expect(oldestText(populated, 'CONFIRMED')).toBe('1 d 19 h');
    expect(oldestText(populated, 'REFUNDS')).toBeNull();
    expect(oldestText(populated, 'MESSAGES')).toBeNull();
    expect(oldestText({ ...populated, asOf: '2026-12-17T09:15:00.004Z' }, 'CONFIRMED')).toBe('under 1 min');
    expect(oldestText({ ...populated, asOf: '2026-12-17T09:14:59Z' }, 'CONFIRMED')).toBe('under 1 min');
  });

  it.each([
    [[24, 72], ['Under 1 day', '1 to 3 days', '3 days or more']],
    [[12, 48], ['Under 12 hours', '12 hours to 2 days', '2 days or more']],
    [[1, 2], ['Under 1 hour', '1 to 2 hours', '2 hours or more']],
    [[24, 168], ['Under 1 day', '1 to 7 days', '7 days or more']],
    [[6, 24], ['Under 6 hours', '6 hours to 1 day', '1 day or more']],
  ])('labels the boundaries %j', (boundaries, labels) => {
    expect(bucketLabels(boundaries)).toEqual(labels);
  });

  it('puts an age exactly on a boundary in the older bucket', () => {
    const asOf = '2026-12-19T00:00:00Z';
    const since = (hours: number) => new Date(Date.parse(asOf) - hours * 3_600_000).toISOString();
    expect([0, 23.99, 24, 71.99, 72, 500].map((hours) => bucketOf(asOf, since(hours), [24, 72]))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('compares instants to the millisecond across fraction widths', () => {
    expect(sameInstant('2026-12-18T22:01:44.512Z', '2026-12-18T22:01:44.512345Z')).toBe(true);
    expect(sameInstant('2026-12-18T22:01:44Z', '2026-12-18T22:01:44.000000Z')).toBe(true);
    expect(sameInstant('2026-12-18T22:01:44.512Z', '2026-12-18T22:01:44.513Z')).toBe(false);
  });

  it('subtracts per queue and per bucket, and has no buckets for MESSAGES', () => {
    const after = changed((body) => {
      body.queues[0].count = 13; body.queues[0].aging = [11, 1, 1];
      body.queues[9].count = 5;
    });
    const delta = queueDelta(populated, after);
    expect(delta.PLACED).toEqual({ count: 1, aging: [-1, 1, 1] });
    expect(delta.MESSAGES).toEqual({ count: 2, aging: null });
    expect(delta.CONFIRMED).toEqual({ count: 0, aging: [0, 0, 0] });
    expect(Object.keys(delta)).toEqual([...queueNames]);
  });

  it('finds a queue entry and a person in the delivery load', () => {
    expect(entryOf(populated, 'OUT_FOR_DELIVERY').count).toBe(9);
    expect(loadOf(populated, 'rider.karim')).toEqual({ ready: 2, out: 3 });
    expect(loadOf(populated, 'nobody')).toBeNull();
  });

  it('builds synthetic bodies that pass the shape check', () => {
    expect(() => expectWorkQueues(syntheticWorkQueues())).not.toThrow();
    const body = syntheticWorkQueues({
      asOf: '2026-12-19T04:00:00.000Z', queues: { PLACED: { count: 3, ageSeconds: 30 * 3_600 }, MESSAGES: { count: 2 },
        REVIEW: { count: 4, ageSeconds: 4 * 86_400, aging: [1, 1, 2] } },
      people: [{ username: 'rider.a', ready: 1, out: 1 }, { username: 'rider.b', ready: 1, out: 0 }], totalPeople: 9,
    });
    expect(expectWorkQueues(body)).toBe(body);
    expect(entryOf(body, 'PLACED')).toMatchObject({ count: 3, aging: [0, 3, 0] });
    expect(entryOf(body, 'REVIEW').aging).toEqual([1, 1, 2]);
    expect(entryOf(body, 'MESSAGES')).toEqual({ queue: 'MESSAGES', count: 2, oldestSince: null, aging: null });
    expect(body.deliveryLoad.totalPeople).toBe(9);
  });
});

describe('U-48-H1 load helpers', () => {
  it('reads the 50th listed load, or 0 while fewer than 50 people are listed', () => {
    expect(fiftiethLoad(populated)).toBe(0);
    const people = Array.from({ length: 50 }, (_, index) => ({ username: `rider.${String(index).padStart(2, '0')}`, ready: 60 - index, out: 1 }));
    expect(fiftiethLoad(syntheticWorkQueues({ people, totalPeople: 70 }))).toBe(11 + 1);
  });

  it('closeOut refuses a malformed Tracking Number before any call', async () => {
    const call = vi.fn();
    await expect(closeOut({ call } as unknown as ApiSession, { trackingNumber: 'nope', orderId: 'x', placedAt: '' })).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('U-48-H1 ageBy, ageOrder and olderThanAll', () => {
  const anchor = '2026-12-17T04:00:00.123456Z';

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
  });

  it('ageBy selects one Order by Tracking Number and moves back by the interval', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1');
    ageBy(tracking, '90 minutes');
    const sql = sqlOf();
    expect(sql.split(`o.tracking_number = '${tracking}'`).length, 'one Order is selected, once').toBe(2);
    expect(sql).toContain('(-interval \'90 minutes\') AS delta');
    expect(sql.match(/interval '/g)?.length, 'the interval is written once').toBe(1);
  });

  it.each([
    ['a malformed Tracking Number', 'MW-7K3Q-92XD\' OR \'1\'=\'1', '2 days', 'Tracking Number'],
    ['an empty Tracking Number', '', '2 days', 'Tracking Number'],
    ['a null id', null as unknown as string, '2 days', 'Tracking Number'],
    ['a negative interval', tracking, '-2 days', 'age'],
    ['an unparsable interval', tracking, 'tomorrow', 'age'],
    ['an interval with SQL', tracking, '1 day\'; DROP TABLE orders;--', 'age'],
    ['a fractional interval', tracking, '1.5 hours', 'age'],
    ['an empty interval', tracking, '', 'age'],
    ['a null interval', tracking, null as unknown as string, 'age'],
  ])('ageBy and ageOrder refuse %s before any SQL', (_name, id, age, message) => {
    expect(() => ageBy(id, age)).toThrow(message);
    expect(() => ageOrder(id, 'PLACED', age)).toThrow(message);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('refuses a schema that is not the test schema, and MESSAGES, before any SQL', () => {
    expect(() => ageOrder(tracking, 'MESSAGES', '2 days')).toThrow('no age');
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => ageBy(tracking, '2 days')).toThrow('schema');
    expect(() => olderThanAll('PLACED', tracking)).toThrow('schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('throws unless exactly one Order moved', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    expect(() => ageBy(tracking, '2 days')).toThrow('no single Order');
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    expect(() => ageOrder(tracking, 'PLACED', '2 days')).toThrow('no single Order');
  });

  it('ageOrder moves an Order queue by placed_at and reads the anchor back', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce(anchor);
    expect(ageOrder(tracking, 'CASH_TO_RECORD', '3 days')).toBe(anchor);
    expect(sqlOf(0)).toContain('(now() - interval \'3 days\') - o.placed_at');
    expect(sqlOf(1)).toContain(`tracking_number = '${tracking}'`);
    expect(sqlOf(1)).toContain('o.placed_at');
    expect(vi.mocked(execFileSync)).toHaveBeenCalledTimes(2);
  });

  it('ageOrder anchors REFUNDS on the pending request and REFUNDS_TO_SEND on the approved, unrecorded one', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce(anchor).mockReturnValueOnce('1').mockReturnValueOnce(anchor);
    ageOrder(tracking, 'REFUNDS', '2 days');
    expect(sqlOf(0)).toContain('SELECT r.requested_at');
    expect(sqlOf(0)).toContain('\'PENDING_REVIEW\'');
    ageOrder(tracking, 'REFUNDS_TO_SEND', '2 days');
    expect(sqlOf(2)).toContain('SELECT r.decided_at');
    expect(sqlOf(2)).toContain('\'APPROVED\'');
    expect(sqlOf(2)).toContain('NOT EXISTS');
    expect(sqlOf(0)).not.toContain('r.decided_at');
  });

  it('ageOrder refuses an anchor that cannot be read back', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce('');
    expect(() => ageOrder(tracking, 'PLACED', '1 day')).toThrow('read back');
  });

  it('olderThanAll ages the Order beyond the oldest anchor of its kind and returns its anchor', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('5000').mockReturnValueOnce('1').mockReturnValueOnce(anchor);
    expect(olderThanAll('PLACED', tracking, 7)).toBe(anchor);
    expect(sqlOf(0)).toContain(`min(placed_at) FROM ${schema}.orders`);
    expect(sqlOf(1)).toContain(`interval '${5_000 + 86_400 + 7 * 60} seconds'`);
    expect(sqlOf(1)).toContain(`tracking_number = '${tracking}'`);
  });

  it('olderThanAll accepts an oldest anchor older than 115 days (an interval of 8 or 9 digits of seconds)', () => {
    const oldest = 12_000_000;
    vi.mocked(execFileSync).mockReturnValueOnce(String(oldest)).mockReturnValueOnce('1').mockReturnValueOnce(anchor);
    expect(olderThanAll('PLACED', tracking, 7)).toBe(anchor);
    expect(sqlOf(1)).toContain(`interval '${oldest + 86_400 + 7 * 60} seconds'`);
    vi.mocked(execFileSync).mockReturnValueOnce('1');
    ageBy(tracking, '999999999 seconds');
    expect(sqlOf(3)).toContain('interval \'999999999 seconds\'');
    expect(() => ageBy(tracking, '1000000000 seconds')).toThrow('age');
  });

  it('olderThanAll reads the refund request minimum for the refund queues', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('0').mockReturnValueOnce('1').mockReturnValueOnce(anchor)
      .mockReturnValueOnce('0').mockReturnValueOnce('1').mockReturnValueOnce(anchor);
    olderThanAll('REFUNDS', tracking, 1);
    olderThanAll('REFUNDS_TO_SEND', tracking, 1);
    expect(sqlOf(0)).toContain('min(requested_at)');
    expect(sqlOf(3)).toContain('min(decided_at)');
  });

  it('olderThanAll picks a random 1 to 59 minutes by default', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('0').mockReturnValueOnce('1').mockReturnValueOnce(anchor);
    olderThanAll('PLACED', tracking);
    const seconds = Number(/interval '(\d+) seconds'/.exec(sqlOf(1))?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(86_400 + 60);
    expect(seconds).toBeLessThanOrEqual(86_400 + 59 * 60);
    expect(seconds % 60).toBe(0);
  });

  it.each([
    ['a malformed Tracking Number', 'nope', 3, 'Tracking Number'],
    ['a negative number of minutes', tracking, -1, 'minutes'],
    ['a fractional number of minutes', tracking, 1.5, 'minutes'],
  ])('olderThanAll refuses %s before any SQL', (_name, id, minutes, message) => {
    expect(() => olderThanAll('PLACED', id, minutes)).toThrow(message);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('olderThanAll refuses an unreadable oldest age and MESSAGES', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('abc');
    expect(() => olderThanAll('PLACED', tracking, 3)).toThrow('oldest age');
    vi.mocked(execFileSync).mockReset();
    expect(() => olderThanAll('MESSAGES', tracking, 3)).toThrow('no age');
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('U-48-H1 request counter', () => {
  const stub = (answer: (input: unknown) => Promise<unknown>) => {
    const calls: unknown[][] = [];
    const target: CounterTarget = {
      fetch: function (this: unknown, ...args: unknown[]) { calls.push([this, ...args]); return answer(args[0]); },
    };
    return { target, calls };
  };
  const route = 'https://api.example.test/api/staff/work-queues';

  it('counts a call that is aborted, one that never gets an answer and a 401 leg', async () => {
    const aborted = stub(() => Promise.reject(new Error('aborted')));
    workQueuesRequestCounter(aborted.target);
    await expect(aborted.target.fetch(route)).rejects.toThrow('aborted');
    expect(aborted.target.__workQueueRequests).toBe(1);

    const unanswered = stub(() => new Promise(() => undefined));
    workQueuesRequestCounter(unanswered.target);
    void unanswered.target.fetch(route);
    expect(unanswered.target.__workQueueRequests, 'counted synchronously, before any answer').toBe(1);

    const unauthorized = stub(() => Promise.resolve({ status: 401 }));
    workQueuesRequestCounter(unauthorized.target);
    await unauthorized.target.fetch(route);
    await unauthorized.target.fetch(route);
    expect(unauthorized.target.__workQueueRequests, 'a 401 leg and its resend are two calls').toBe(2);
  });

  it('restarts at 0 for each document, reads a string, a URL and a Request, and ignores other routes', async () => {
    const { target } = stub(() => Promise.resolve({ status: 200 }));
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

  it('forwards the call unchanged with its target and returns the same promise', () => {
    const answer = Promise.resolve({ status: 200 });
    const { target, calls } = stub(() => answer);
    workQueuesRequestCounter(target);
    const init = { method: 'GET' };
    expect(target.fetch(route, init)).toBe(answer);
    expect(calls[0][0]).toBe(target);
    expect(calls[0].slice(1)).toEqual([route, init]);
  });

  it('is self-contained so addInitScript can serialize it', () => {
    const source = workQueuesRequestCounter.toString();
    expect(source).toContain('/api/staff/work-queues');
    expect(source).not.toContain('workQueuesRoute');
  });
});

// ───────────────────────────────────────────── Fake pages ─────────────────────────────────────────────

type Handler = (...args: unknown[]) => void;
type RouteHandler = (route: Route) => Promise<unknown>;

/** Page events: `emit('response', …)` calls what `captureWorkQueues` registered. */
function fakeEvents() {
  const handlers = new Map<string, Handler[]>();
  return {
    on: (event: string, handler: Handler) => { handlers.set(event, [...(handlers.get(event) ?? []), handler]); },
    emit: (event: string, ...args: unknown[]) => { for (const handler of handlers.get(event) ?? []) handler(...args); },
  };
}
const readUrl = `${apiUrl}${workQueuesRoute}`;
function fakeResponse(status: number, body: unknown = populated, url = readUrl, method = 'GET') {
  return {
    url: () => url, status: () => status, request: () => ({ method: () => method }),
    headers: () => ({ 'x-request-id': 'synthetic-id', 'cache-control': 'no-store' }), json: async () => body,
  };
}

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
function fakeDashboardPage(initial: Partial<UiState> = {}) {
  const events = fakeEvents();
  const state: UiState = { refreshPresent: true, refreshBusy: false, loading: false, alert: false, refreshAlert: false, ...initial };
  const page = new Proxy({ on: events.on }, {
    get(target, property) {
      if (property === 'on') return target.on;
      return (...args: unknown[]) => (fakeLocator('page', state) as Record<string, (...a: unknown[]) => unknown>)[String(property)](...args);
    },
  }) as unknown as Page;
  return { page, state, events };
}

describe('U-48-H1 captureWorkQueues and countWorkQueuesReads', () => {
  it('records answers other than 401 and routed failures in order, and counts them', async () => {
    const { page, events } = fakeDashboardPage();
    const capture = captureWorkQueues(page);
    expect(countWorkQueuesReads(page)).toBe(0);
    events.emit('response', fakeResponse(401, contract.errors.unauthenticated.body));
    expect(countWorkQueuesReads(page), 'a 401 leg is not a logical read').toBe(0);
    events.emit('response', fakeResponse(200));
    events.emit('requestfailed', { url: () => readUrl, method: () => 'GET' });
    events.emit('response', fakeResponse(503, contract.errors.internal.body));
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
  });

  it('keeps last() on the last 200 when a failure answer follows it', async () => {
    const { page, events } = fakeDashboardPage();
    const capture = captureWorkQueues(page);
    events.emit('response', fakeResponse(500, contract.errors.internal.body));
    expect(capture.last(), 'no 200 yet').toBeUndefined();
    events.emit('response', fakeResponse(200));
    events.emit('response', fakeResponse(500, contract.errors.internal.body));
    await capture.settled();
    expect(capture.last()?.body).toEqual(populated);
  });

  it('ignores other routes, other methods and other origins', () => {
    const { page, events } = fakeDashboardPage();
    captureWorkQueues(page);
    events.emit('response', fakeResponse(200, {}, `${apiUrl}/api/staff/orders`));
    events.emit('response', fakeResponse(200, {}, readUrl, 'POST'));
    events.emit('response', fakeResponse(200, {}, `https://elsewhere.example.test${workQueuesRoute}`));
    events.emit('requestfailed', { url: () => `${apiUrl}/api/staff/reports/summary`, method: () => 'GET' });
    expect(countWorkQueuesReads(page)).toBe(0);
  });

  it('refuses to count before a capture was made for the page', () => {
    expect(() => countWorkQueuesReads({})).toThrow('captureWorkQueues');
  });
});

describe('U-48-H1 awaitDashboardSettled', () => {
  it('returns once an answered read is in and the page is idle', async () => {
    const { page, events } = fakeDashboardPage();
    captureWorkQueues(page);
    const since = countWorkQueuesReads(page);
    events.emit('response', fakeResponse(200));
    await expect(awaitDashboardSettled(page, since, 500)).resolves.toBeUndefined();
  });

  it('does not return while Refresh is aria-busy, then returns when it is not', async () => {
    const { page, state, events } = fakeDashboardPage({ refreshBusy: true });
    captureWorkQueues(page);
    events.emit('response', fakeResponse(200));
    let settled = false;
    const waiting = awaitDashboardSettled(page, 0, 2_000).then(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(settled, 'still busy').toBe(false);
    state.refreshBusy = false;
    await waiting;
    expect(settled).toBe(true);
  });

  it('does not return while the loading line shows', async () => {
    const { page, state, events } = fakeDashboardPage({ loading: true });
    captureWorkQueues(page);
    events.emit('response', fakeResponse(200));
    await expect(awaitDashboardSettled(page, 0, 150)).rejects.toThrow('did not settle');
    state.loading = false;
    await expect(awaitDashboardSettled(page, 0, 500)).resolves.toBeUndefined();
  });

  it('does not return without a new answer, whatever is on screen', async () => {
    const { page, events } = fakeDashboardPage();
    captureWorkQueues(page);
    events.emit('response', fakeResponse(200));
    await expect(awaitDashboardSettled(page, 1, 150)).rejects.toThrow('did not settle');
  });

  it('does not return on a 401 leg', async () => {
    const { page, events } = fakeDashboardPage();
    captureWorkQueues(page);
    events.emit('response', fakeResponse(401, contract.errors.unauthenticated.body));
    await expect(awaitDashboardSettled(page, 0, 150)).rejects.toThrow('did not settle');
  });

  it('does not return while a failure alert is still showing without a new captured answer', async () => {
    for (const alert of [{ alert: true }, { refreshAlert: true }]) {
      const { page, events } = fakeDashboardPage(alert);
      captureWorkQueues(page);
      events.emit('response', fakeResponse(503, contract.errors.internal.body));
      await expect(awaitDashboardSettled(page, 1, 150)).rejects.toThrow('did not settle');
    }
  });

  it('returns on a new routed failure even while an older alert shows', async () => {
    const { page, events } = fakeDashboardPage({ refreshAlert: true });
    captureWorkQueues(page);
    const since = countWorkQueuesReads(page);
    setTimeout(() => events.emit('requestfailed', { url: () => readUrl, method: () => 'GET' }), 60);
    await expect(awaitDashboardSettled(page, since, 1_000)).resolves.toBeUndefined();
  });

  it('returns when the failure alert appears after the call (a timeout has no answer)', async () => {
    const { page, state } = fakeDashboardPage();
    captureWorkQueues(page);
    setTimeout(() => { state.alert = true; }, 60);
    await expect(awaitDashboardSettled(page, 0, 1_000)).resolves.toBeUndefined();
  });

  it('waits for the bodies of the captured answers', async () => {
    const { page, events } = fakeDashboardPage();
    const capture = captureWorkQueues(page);
    events.emit('response', fakeResponse(200));
    await awaitDashboardSettled(page, 0, 500);
    expect(capture.entries[0].body).toEqual(populated);
  });
});

// ───────────────────────────────────────────── Routes ─────────────────────────────────────────────

/** A page that records the one route a helper installs; `serve` runs the handler as the browser would for a matching request. */
function fakeRoutePage() {
  const installed: { matcher: (url: URL) => boolean; handler: RouteHandler }[] = [];
  const page = {
    route: async (matcher: (url: URL) => boolean, handler: RouteHandler) => { installed.push({ matcher, handler }); },
    unroute: vi.fn(async () => undefined),
  } as unknown as Page;
  return { page, installed, unroute: (page as unknown as { unroute: ReturnType<typeof vi.fn> }).unroute };
}

type Served = { status: number; text: string };
/** A route whose server answers come from `answers` in order; every call is recorded. */
function fakeRoute(answers: Served[], method = 'GET') {
  let index = 0;
  const route = {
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
  return route;
}
const served = (body: unknown, status = 200): Served => ({ status, text: JSON.stringify(body) });
const olderBody = changed((body) => { body.queues[0].count = 1; body.queues[0].aging = [1, 0, 0]; });
const newerBody = changed((body) => { body.queues[0].count = 2; body.queues[0].aging = [2, 0, 0]; });

describe('U-48-H1 holdOlderRead', () => {
  it('matches only the work-queue route on the API origin', async () => {
    const { page, installed } = fakeRoutePage();
    await holdOlderRead(page);
    const { matcher } = installed[0];
    expect(matcher(new URL(`${apiUrl}${workQueuesRoute}`))).toBe(true);
    expect(matcher(new URL(`${apiUrl}${workQueuesRoute}?x=1`))).toBe(true);
    expect(matcher(new URL(`${apiUrl}/api/staff/orders`))).toBe(false);
    expect(matcher(new URL(`https://elsewhere.example.test${workQueuesRoute}`))).toBe(false);
  });

  it('delivers the body fetched at hold time, not newer data, and only after release', async () => {
    const { page, installed } = fakeRoutePage();
    const held = await holdOlderRead(page);
    const route = fakeRoute([served(olderBody), served(newerBody)]);
    const handled = installed[0].handler(route as unknown as Route);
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

  it('passes a 401 leg straight through, keeps fetched pending, and holds the resend', async () => {
    const { page, installed } = fakeRoutePage();
    const held = await holdOlderRead(page);
    let fetchedBody: WorkQueuesBody | null = null;
    void held.fetched.then((body) => { fetchedBody = body; });
    const leg = fakeRoute([served(contract.errors.unauthenticated.body, 401)]);
    await installed[0].handler(leg as unknown as Route);
    expect(leg.fulfill).toHaveBeenCalledTimes(1);
    expect(leg.fulfill.mock.calls[0][0]).toHaveProperty('response');
    expect(leg.fulfill.mock.calls[0][0]).not.toHaveProperty('body');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetchedBody, 'fetched stays pending across a 401 leg').toBeNull();

    const resend = fakeRoute([served(olderBody)]);
    const handled = installed[0].handler(resend as unknown as Route);
    await expect(held.fetched).resolves.toEqual(olderBody);
    expect(resend.fulfill, 'the resend is held, not delivered').not.toHaveBeenCalled();
    held.release();
    await handled;
    expect(resend.fulfill.mock.calls[0][0]).toMatchObject({ body: JSON.stringify(olderBody) });
  });

  it('is unchanged by data written after fetched resolved', async () => {
    const { page, installed } = fakeRoutePage();
    const held = await holdOlderRead(page);
    const answers = [served(olderBody)];
    const route = fakeRoute(answers);
    const handled = installed[0].handler(route as unknown as Route);
    await held.fetched;
    answers[0] = served(newerBody);
    held.release();
    await handled;
    expect(route.fulfill.mock.calls[0][0]).toMatchObject({ body: JSON.stringify(olderBody) });
  });

  it('lets later reads and other methods through untouched', async () => {
    const { page, installed } = fakeRoutePage();
    const held = await holdOlderRead(page);
    const post = fakeRoute([served(olderBody)], 'POST');
    await installed[0].handler(post as unknown as Route);
    expect(post.fallback).toHaveBeenCalledTimes(1);
    expect(post.fetch).not.toHaveBeenCalled();
    const first = fakeRoute([served(olderBody)]);
    const handled = installed[0].handler(first as unknown as Route);
    await held.fetched;
    const later = fakeRoute([served(newerBody)]);
    await installed[0].handler(later as unknown as Route);
    expect(later.fallback).toHaveBeenCalledTimes(1);
    expect(later.fetch).not.toHaveBeenCalled();
    held.release();
    await handled;
  });
});

describe('U-48-H1 failWorkQueuesReads', () => {
  it('fails every read until removed when times is omitted', async () => {
    const { page, installed, unroute } = fakeRoutePage();
    const remove = await failWorkQueuesReads(page, 503);
    for (let read = 0; read < 5; read += 1) {
      const route = fakeRoute([served(populated)]);
      await installed[0].handler(route as unknown as Route);
      expect(route.fulfill, `read ${read}`).toHaveBeenCalledTimes(1);
      expect(route.fulfill.mock.calls[0][0]).toMatchObject({ status: 503 });
      expect(JSON.parse((route.fulfill.mock.calls[0][0] as { body: string }).body)).toEqual({
        code: 'INTERNAL_ERROR', message: 'Something went wrong.', requestId: 'synthetic-work-queue-failure' });
    }
    await remove();
    expect(unroute).toHaveBeenCalledWith(installed[0].matcher, installed[0].handler);
  });

  it('fails exactly n reads when times is given, then lets the rest pass', async () => {
    const { page, installed } = fakeRoutePage();
    await failWorkQueuesReads(page, 500, 2);
    const routes = [0, 1, 2, 3].map(() => fakeRoute([served(populated)]));
    for (const route of routes) await installed[0].handler(route as unknown as Route);
    expect(routes.map((route) => route.fulfill.mock.calls.length)).toEqual([1, 1, 0, 0]);
    expect(routes.map((route) => route.fallback.mock.calls.length)).toEqual([0, 0, 1, 1]);
  });

  it('never counts or fails a 401 leg, so the refresh still works', async () => {
    const { page, installed } = fakeRoutePage();
    await failWorkQueuesReads(page, 503, 1);
    const leg = fakeRoute([served(contract.errors.unauthenticated.body, 401)]);
    await installed[0].handler(leg as unknown as Route);
    expect(leg.fulfill.mock.calls[0][0]).toHaveProperty('response');
    expect(leg.fulfill.mock.calls[0][0]).not.toHaveProperty('status');
    const first = fakeRoute([served(populated)]);
    await installed[0].handler(first as unknown as Route);
    expect(first.fulfill.mock.calls[0][0]).toMatchObject({ status: 503 });
    const second = fakeRoute([served(populated)]);
    await installed[0].handler(second as unknown as Route);
    expect(second.fallback).toHaveBeenCalledTimes(1);
  });

  it('answers a defensive 403 with the access-denied envelope and an abort with a failed request', async () => {
    const { page, installed } = fakeRoutePage();
    await failWorkQueuesReads(page, 403, 1);
    const denied = fakeRoute([served(populated)]);
    await installed[0].handler(denied as unknown as Route);
    expect(JSON.parse((denied.fulfill.mock.calls[0][0] as { body: string }).body)).toMatchObject({ code: 'ACCESS_DENIED' });
    expect(denied.fulfill.mock.calls[0][0]).toMatchObject({ status: 403 });

    const aborting = fakeRoutePage();
    await failWorkQueuesReads(aborting.page, 'abort', 1);
    const aborted = fakeRoute([served(populated)]);
    await aborting.installed[0].handler(aborted as unknown as Route);
    expect(aborted.abort).toHaveBeenCalledWith('failed');
    expect(aborted.fulfill).not.toHaveBeenCalled();
  });

  it('leaves other methods alone', async () => {
    const { page, installed } = fakeRoutePage();
    await failWorkQueuesReads(page, 503);
    const post = fakeRoute([served(populated)], 'POST');
    await installed[0].handler(post as unknown as Route);
    expect(post.fallback).toHaveBeenCalledTimes(1);
    expect(post.fetch).not.toHaveBeenCalled();
  });
});

describe('U-48-H1 stubWorkQueues', () => {
  it('answers a GET with the body as no-store JSON, and refuses to serve a body that fails the shape check', async () => {
    const { page, installed, unroute } = fakeRoutePage();
    const remove = await stubWorkQueues(page, olderBody);
    const route = fakeRoute([served(populated)]);
    await installed[0].handler(route as unknown as Route);
    expect(route.fulfill.mock.calls[0][0]).toMatchObject({
      status: 200, contentType: 'application/json', body: JSON.stringify(olderBody),
      headers: { 'Cache-Control': 'no-store', 'X-Request-ID': 'synthetic-work-queues' },
    });
    const post = fakeRoute([served(populated)], 'POST');
    await installed[0].handler(post as unknown as Route);
    expect(post.fallback).toHaveBeenCalledTimes(1);
    await remove();
    expect(unroute).toHaveBeenCalledTimes(1);

    const bad = fakeRoutePage();
    await stubWorkQueues(bad.page, () => changed((body) => { body.queues.pop(); }));
    await expect(bad.installed[0].handler(fakeRoute([served(populated)]) as unknown as Route)).rejects.toThrow();
  });

  it('serves a body that fails the shape check as it is when unchecked, for the case that needs a 200 the page must refuse', async () => {
    const { page, installed } = fakeRoutePage();
    const bad = changed((body) => { body.queues[0] = { ...body.queues[0], count: body.queues[0].count + 1 }; });
    await stubWorkQueues(page, bad, { unchecked: true });
    const route = fakeRoute([served(populated)]);
    await installed[0].handler(route as unknown as Route);
    expect(route.fulfill.mock.calls[0][0]).toMatchObject({ status: 200, body: JSON.stringify(bad) });
    expect(() => expectWorkQueues(bad), 'positive control: the body does fail the shape check').toThrow();
  });

  it('serves the current body each time when given a function', async () => {
    const { page, installed } = fakeRoutePage();
    let current = olderBody;
    await stubWorkQueues(page, () => current);
    const first = fakeRoute([served(populated)]);
    await installed[0].handler(first as unknown as Route);
    current = newerBody;
    const second = fakeRoute([served(populated)]);
    await installed[0].handler(second as unknown as Route);
    expect(first.fulfill.mock.calls[0][0]).toMatchObject({ body: JSON.stringify(olderBody) });
    expect(second.fulfill.mock.calls[0][0]).toMatchObject({ body: JSON.stringify(newerBody) });
  });
});

// ───────────────────────────────────────────── API client ─────────────────────────────────────────────

function fakeApiResponse(status: number, body: unknown, headers: Record<string, string> = { 'cache-control': 'no-store', 'x-request-id': 'req-1' }) {
  return { status: () => status, headers: () => headers, json: async () => body, text: async () => JSON.stringify(body) };
}

describe('U-48-H1 workQueuesApi and expectParity', () => {
  it('sends the route with the query as given, with or without its question mark, and any method', async () => {
    const call = vi.fn<(method: string, path: string, options?: Record<string, unknown>) => Promise<ReturnType<typeof fakeApiResponse>>>(
      async () => fakeApiResponse(200, populated));
    const api = workQueuesApi({ call } as unknown as ApiSession);
    await api.raw('');
    await api.raw('?period=TODAY');
    await api.raw('tab=REVIEW');
    await api.raw('?', 'GET');
    await api.raw('', 'POST', { headers: { 'X-XSRF-TOKEN': 'synthetic' } });
    await api.raw('', 'GET', { token: null });
    expect(call.mock.calls.map((args) => [args[0], args[1]])).toEqual([
      ['GET', workQueuesRoute], ['GET', `${workQueuesRoute}?period=TODAY`], ['GET', `${workQueuesRoute}?tab=REVIEW`],
      ['GET', `${workQueuesRoute}?`], ['POST', workQueuesRoute], ['GET', workQueuesRoute],
    ]);
    expect(call.mock.calls[4][2]).toMatchObject({ headers: { 'X-XSRF-TOKEN': 'synthetic' } });
    expect(call.mock.calls[5][2]).toMatchObject({ token: null });
  });

  it('read checks status, no-store, a request id and the body shape', async () => {
    const answer = (status: number, body: unknown, headers?: Record<string, string>) =>
      workQueuesApi({ call: async () => fakeApiResponse(status, body, headers) } as unknown as ApiSession).read();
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
      return fakeApiResponse(200, { items: [], page: 0, size: 20, totalItems: total });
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

  it('sameness helpers agree: a queue entry has the keys the page object reads', () => {
    expect(Object.keys(entryOf(populated, 'PLACED'))).toEqual(['queue', 'count', 'oldestSince', 'aging']);
  });
});
