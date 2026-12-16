import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import contract from './fixtures/reportsContract.json';
import {
  countReportReads, displayFigures, dhakaInstant, emptyReportDays, expectedDelta, expectReport, lastFullWeek, loosely,
  moveDeliveredTo, presetDates, reportCopy, reportDelta, reportKeyOrder, reportMoney, reportQueryString,
  reportRequestCounter, reportRoutes, reportUnits, shiftOrderTo, syntheticReportBody, type CounterTarget, type ReportBody,
} from './browser/reportsSupport';
import { testSchemaVariable } from './browser/testApi';

// The Ticket 50 browser specs trust these helpers to say what a report body must look like, to date a fixture into the
// past by SQL scoped to one Order, to find empty days, to count requests the page makes and to compute deltas: a shape check
// that accepted a net other than collected minus refunded, SQL that moved another Order, a counter that missed an aborted
// call or an empty-day search that never stopped would let a real defect pass or hang a run.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;
const sevenDays = contract.success.lastSevenDays;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('U-50-F5 contract', () => {
  it('names the route and builds the two query forms', () => {
    expect(reportRoutes.summary).toBe('/api/staff/reports/summary');
    expect(reportRoutes.page).toBe('/staff/reports');
    expect(reportQueryString({ period: 'LAST_7_DAYS' })).toBe('period=LAST_7_DAYS');
    expect(reportQueryString({ from: '2026-12-01', to: '2026-12-16' })).toBe('from=2026-12-01&to=2026-12-16');
  });

  it('computes the inclusive Dhaka dates of each preset', () => {
    expect(presetDates('TODAY', '2026-12-16')).toEqual({ from: '2026-12-16', to: '2026-12-16' });
    expect(presetDates('LAST_7_DAYS', '2026-12-16')).toEqual({ from: '2026-12-10', to: '2026-12-16' });
    expect(presetDates('LAST_30_DAYS', '2026-12-16')).toEqual({ from: '2026-11-17', to: '2026-12-16' });
  });

  it('fills the copy templates', () => {
    expect(reportCopy.refreshFailed('16 Dec 2026, 10:41 am')).toBe('Couldn\'t refresh. Showing data from 16 Dec 2026, 10:41 am.');
    expect(reportCopy.echo('2026-12-10', '2026-12-16')).toContain('10 Dec 2026');
    expect(reportCopy.echo('2026-12-10', '2026-12-16')).toContain('· Asia/Dhaka · both dates included');
    expect(loosely('Couldn\'t refresh.').test('Couldn’t refresh. Showing')).toBe(true);
    expect(loosely('Couldn\'t refresh.').test('Could not refresh')).toBe(false);
  });

  it('shows money and counts as the tiles do, with U+2212 for a negative net', () => {
    expect(displayFigures(contract.success.negativeNet)).toEqual({
      orders: '0', original: '৳0.00', collected: '৳0.00', refunded: '৳1,040.00', net: '−৳1,040.00',
    });
    expect(displayFigures(sevenDays).orders).toBe('46');
    expect(displayFigures({ ...sevenDays, ordersPlaced: 12345 }).orders).toBe('12,345');
  });
});

describe('U-50-F5 fixture and expectReport', () => {
  it('matches the Impl C3 example', () => {
    expect(contract.success.lastSevenDays).toEqual({
      period: 'LAST_7_DAYS', from: '2026-12-10', to: '2026-12-16', timezone: 'Asia/Dhaka',
      asOf: '2026-12-16T04:41:07.123456Z', ordersPlaced: 46, originalOrderValue: '58420.00', collected: '41905.00',
      refunded: '2140.00', netCollections: '39765.00',
    });
    expect(Object.keys(sevenDays)).toEqual(reportKeyOrder);
  });

  it.each([
    ['lastSevenDays', 'LAST_7_DAYS'], ['custom', 'CUSTOM'], ['zeroPeriod', 'LAST_30_DAYS'], ['negativeNet', 'TODAY'],
  ] as const)('accepts the %s example', (name, period) => {
    expect(expectReport(contract.success[name], { period }).period).toBe(period);
  });

  it('accepts asOf with no, three, six and nine fraction digits', () => {
    for (const asOf of ['2026-12-16T04:41:07Z', '2026-12-16T04:41:07.123Z', '2026-12-16T04:41:07.123456Z',
      '2026-12-16T04:41:07.123456789Z']) {
      expect(() => expectReport({ ...sevenDays, asOf }, { period: 'LAST_7_DAYS' })).not.toThrow();
    }
  });

  it.each([
    ['a missing key', (body: Record<string, unknown>) => { const { refunded, ...rest } = body; void refunded; return rest; }],
    ['an extra key', (body: Record<string, unknown>) => ({ ...body, extra: 1 })],
    ['keys in another order', (body: Record<string, unknown>) => Object.fromEntries(Object.entries(body).reverse())],
    ['a net that is not collected minus refunded', (body: Record<string, unknown>) => ({ ...body, netCollections: '39765.01' })],
    ['money at another scale', (body: Record<string, unknown>) => ({ ...body, collected: '41905.0' })],
    ['money as a number', (body: Record<string, unknown>) => ({ ...body, collected: 41905 })],
    ['a negative collected', (body: Record<string, unknown>) => ({ ...body, collected: '-1.00', netCollections: '-2141.00' })],
    ['another timezone', (body: Record<string, unknown>) => ({ ...body, timezone: 'UTC' })],
    ['an asOf without Z', (body: Record<string, unknown>) => ({ ...body, asOf: '2026-12-16T04:41:07.123456' })],
    ['an asOf with 4 fraction digits', (body: Record<string, unknown>) => ({ ...body, asOf: '2026-12-16T04:41:07.1234Z' })],
    ['from after to', (body: Record<string, unknown>) => ({ ...body, from: '2026-12-17' })],
    ['another period echo', (body: Record<string, unknown>) => ({ ...body, period: 'TODAY' })],
    ['a fractional count', (body: Record<string, unknown>) => ({ ...body, ordersPlaced: 1.5 })],
  ])('refuses %s', (_name, change) => {
    expect(() => expectReport(change({ ...sevenDays }), { period: 'LAST_7_DAYS' })).toThrow();
  });

  it('checks the date echo when given', () => {
    expect(() => expectReport(contract.success.custom, { period: 'CUSTOM', from: '2026-12-01', to: '2026-12-16' })).not.toThrow();
    expect(() => expectReport(contract.success.custom, { period: 'CUSTOM', from: '2026-12-02', to: '2026-12-16' })).toThrow();
  });

  it('keeps the error examples as bounded envelopes', () => {
    for (const [status, example] of [[400, contract.errors.badRequest], [401, contract.errors.unauthenticated],
      [403, contract.errors.denied]] as const) {
      expect(example.status).toBe(status);
      expect(Object.keys(example.body)).toEqual(['code', 'message', 'requestId']);
    }
  });
});

describe('U-50-F5 money and deltas', () => {
  it('converts signed money without floating point', () => {
    expect(reportUnits('-1040.00')).toBe(-104000n);
    expect(reportMoney(-104000n)).toBe('-1040.00');
    expect(reportMoney(5n)).toBe('0.05');
    expect(reportMoney(reportUnits('99999999999.99'))).toBe('99999999999.99');
  });

  it('subtracts figure by figure and derives the net', () => {
    const before = { ordersPlaced: 3, originalOrderValue: '100.00', collected: '50.00', refunded: '10.00', netCollections: '40.00' };
    const after = { ordersPlaced: 4, originalOrderValue: '1140.00', collected: '50.00', refunded: '1050.00', netCollections: '-1000.00' };
    expect(reportDelta(before, after)).toEqual({
      ordersPlaced: 1, originalOrderValue: '1040.00', collected: '0.00', refunded: '1040.00', netCollections: '-1040.00',
    });
    expect(expectedDelta({ orders: 1, original: '1040.00', refunded: '1040.00' })).toEqual(reportDelta(before, after));
  });
});

describe('U-50-F5 dates', () => {
  it('lastFullWeek is the previous Monday to Friday in Dhaka, all on or before today, for any day', () => {
    let today = '2026-01-01';
    for (let day = 0; day < 400; day += 1) {
      const week = lastFullWeek(today);
      const monday = new Date(`${week.mon}T00:00:00Z`);
      expect(monday.getUTCDay(), `${today}: Monday-based`).toBe(1);
      expect(Object.values(week).map((date) => new Date(`${date}T00:00:00Z`).getUTCDay())).toEqual([1, 2, 3, 4, 5]);
      expect(week.fri <= today, `${today}: Friday is not in the future`).toBe(true);
      expect(Date.parse(`${today}T00:00:00Z`) - Date.parse(`${week.mon}T00:00:00Z`)).toBeLessThanOrEqual(13 * 86_400_000);
      expect(Date.parse(`${today}T00:00:00Z`) - Date.parse(`${week.mon}T00:00:00Z`)).toBeGreaterThanOrEqual(7 * 86_400_000);
      today = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    }
  });

  it('lastFullWeek on a Monday, a Sunday and a Friday', () => {
    expect(lastFullWeek('2026-12-14').mon).toBe('2026-12-07');
    expect(lastFullWeek('2026-12-13').mon, 'a Sunday belongs to the week before').toBe('2026-11-30');
    expect(lastFullWeek('2026-12-18').mon).toBe('2026-12-07');
    expect(lastFullWeek('2026-12-18').fri).toBe('2026-12-11');
  });

  it('dhakaInstant converts a Dhaka wall time to a whole-minute UTC instant', () => {
    expect(dhakaInstant('2026-12-14', '10:00')).toBe('2026-12-14T04:00:00Z');
    expect(dhakaInstant('2026-12-14', '23:59')).toBe('2026-12-14T17:59:00Z');
    expect(dhakaInstant('2026-12-15', '00:01')).toBe('2026-12-14T18:01:00Z');
    expect(() => dhakaInstant('2026-12-14', '24:00')).toThrow();
    expect(() => dhakaInstant('14/12/2026', '10:00')).toThrow();
  });
});

describe('U-50-F5 shiftOrderTo and moveDeliveredTo', () => {
  it('shiftOrderTo moves one Order by its Tracking Number and nothing else', () => {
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
  });

  it('shiftOrderTo refuses a malformed Tracking Number, instant or schema before any SQL', () => {
    expect(() => shiftOrderTo('MW-7K3Q-92XD\' OR \'1\'=\'1', '2026-12-07T04:00:00Z')).toThrow('Tracking Number');
    expect(() => shiftOrderTo('', '2026-12-07T04:00:00Z')).toThrow('Tracking Number');
    expect(() => shiftOrderTo(tracking, '2026-12-07\'; DROP TABLE x;--')).toThrow('UTC instant');
    expect(() => shiftOrderTo(tracking, '2026-12-07T04:00:00+06:00')).toThrow('UTC instant');
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => shiftOrderTo(tracking, '2026-12-07T04:00:00Z')).toThrow('schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('shiftOrderTo throws unless exactly one Order moved', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    expect(() => shiftOrderTo(tracking, '2026-12-07T04:00:00Z')).toThrow('no single Order');
  });

  it('moveDeliveredTo moves only the Delivered change of one Order', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1');
    moveDeliveredTo(tracking, '2026-12-08T07:00:00Z');
    const sql = sqlOf();
    expect(sql).toContain(`UPDATE ${schema}.order_status_changes SET occurred_at = '2026-12-08T07:00:00Z'::timestamptz`);
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(sql).toContain(`to_status = 'DELIVERED'`);
    expect(sql).not.toContain(`UPDATE ${schema}.orders`);
  });

  it('moveDeliveredTo refuses a malformed Tracking Number or instant, and a miss', () => {
    expect(() => moveDeliveredTo('nope', '2026-12-08T07:00:00Z')).toThrow('Tracking Number');
    expect(() => moveDeliveredTo(tracking, 'tomorrow')).toThrow('UTC instant');
    expect(execFileSync).not.toHaveBeenCalled();
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    expect(() => moveDeliveredTo(tracking, '2026-12-08T07:00:00Z')).toThrow('no single Delivered change');
  });
});

describe('U-50-F5 emptyReportDays', () => {
  const zero: ReportBody = { ...contract.success.zeroPeriod };
  const busy: ReportBody = { ...zero, ordersPlaced: 2, originalOrderValue: '2080.00' };

  it('returns adjacent days 120 to 360 days back once the whole span reads zero', async () => {
    const read = vi.fn().mockResolvedValue(zero);
    const days = await emptyReportDays({ read }, 3, { today: '2026-12-16', random: () => 0 });
    expect(days).toEqual(['2026-08-18', '2026-08-19', '2026-08-20']);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ from: '2026-08-18', to: '2026-08-20' });
    const far = await emptyReportDays({ read }, 2, { today: '2026-12-16', random: () => 0.999999 });
    expect(far).toEqual(['2025-12-21', '2025-12-22']);
  });

  it('retries a busy span with a new start and stops at the first empty one', async () => {
    const read = vi.fn().mockResolvedValueOnce(busy).mockResolvedValueOnce(busy).mockResolvedValue(zero);
    const random = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(0.5).mockReturnValue(0.25);
    const days = await emptyReportDays({ read }, 2, { today: '2026-12-16', random });
    expect(read).toHaveBeenCalledTimes(3);
    expect(days).toHaveLength(2);
    expect(Date.parse(`${days[1]}T00:00:00Z`) - Date.parse(`${days[0]}T00:00:00Z`)).toBe(86_400_000);
  });

  it('gives up after ten tries and treats any non-zero figure as busy', async () => {
    const read = vi.fn().mockResolvedValue(busy);
    await expect(emptyReportDays({ read }, 2, { today: '2026-12-16' })).rejects.toThrow('no 2 empty days in 10 tries');
    expect(read).toHaveBeenCalledTimes(10);
    const refundOnly = vi.fn().mockResolvedValue({ ...zero, refunded: '1.00', netCollections: '-1.00' });
    await expect(emptyReportDays({ read: refundOnly }, 1, { today: '2026-12-16', attempts: 2 })).rejects.toThrow('2 tries');
  });
});

describe('U-50-F5 countReportReads', () => {
  it('counts answers with a status other than 401, from an offset', () => {
    const entries = [{ status: 401 }, { status: 200 }, { status: 503 }, { status: 401 }, { status: 200 }];
    expect(countReportReads(entries)).toBe(3);
    expect(countReportReads(entries, 2)).toBe(2);
    expect(countReportReads([{ status: 401 }])).toBe(0);
    expect(countReportReads([])).toBe(0);
  });
});

describe('U-50-F5 request counter', () => {
  const stub = (answer: (input: unknown) => Promise<unknown>) => {
    const calls: unknown[][] = [];
    const target: CounterTarget = {
      fetch: function (this: unknown, ...args: unknown[]) { calls.push([this, ...args]); return answer(args[0]); },
    };
    return { target, calls };
  };
  const route = 'https://api.example.test/api/staff/reports/summary?period=TODAY';

  it('counts a call that is aborted, one that never gets an answer and a 401 leg', async () => {
    const aborted = stub(() => Promise.reject(new Error('aborted')));
    reportRequestCounter(aborted.target);
    await expect(aborted.target.fetch(route)).rejects.toThrow('aborted');
    expect(aborted.target.__reportRequests).toBe(1);

    const unanswered = stub(() => new Promise(() => undefined));
    reportRequestCounter(unanswered.target);
    void unanswered.target.fetch(route);
    expect(unanswered.target.__reportRequests, 'counted synchronously, before any answer').toBe(1);

    const unauthorized = stub(() => Promise.resolve({ status: 401 }));
    reportRequestCounter(unauthorized.target);
    await unauthorized.target.fetch(route);
    await unauthorized.target.fetch(route);
    expect(unauthorized.target.__reportRequests, 'a 401 leg and its resend are two calls').toBe(2);
  });

  it('reads a string, a URL and a Request, and ignores other routes', async () => {
    const { target } = stub(() => Promise.resolve({ status: 200 }));
    reportRequestCounter(target);
    await target.fetch(route);
    await target.fetch(new URL(route));
    await target.fetch(new Request(route));
    expect(target.__reportRequests).toBe(3);
    await target.fetch('https://api.example.test/api/staff/orders?page=0');
    await target.fetch(new Request('https://api.example.test/api/staff/orders'));
    expect(target.__reportRequests).toBe(3);
  });

  it('forwards the call unchanged with its target and returns the same promise', () => {
    const answer = Promise.resolve({ status: 200 });
    const { target, calls } = stub(() => answer);
    const originalTarget = target;
    reportRequestCounter(target);
    const init = { method: 'GET' };
    const returned = target.fetch(route, init);
    expect(returned).toBe(answer);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(originalTarget);
    expect(calls[0].slice(1)).toEqual([route, init]);
  });

  it('is self-contained so addInitScript can serialize it', () => {
    const source = reportRequestCounter.toString();
    expect(source).toContain('/api/staff/reports/summary');
    expect(source).not.toContain('reportRoutes');
  });
});

describe('U-50-F5 synthetic report bodies', () => {
  it('echoes a preset with its inclusive Dhaka dates and passes the shape check', () => {
    const body = syntheticReportBody('?period=LAST_7_DAYS', '2026-12-16', { ordersPlaced: 3, collected: '99999999999.00' });
    expect(body).toMatchObject({ period: 'LAST_7_DAYS', from: '2026-12-10', to: '2026-12-16', ordersPlaced: 3 });
    expectReport(body, { period: 'LAST_7_DAYS', from: '2026-12-10', to: '2026-12-16' });
    expect(body.netCollections).toBe('99999999999.00');
  });

  it('echoes a custom range as CUSTOM and derives a negative net from collected minus refunded', () => {
    const body = syntheticReportBody('?from=2026-12-01&to=2026-12-02', '2026-12-16', { refunded: '1040.00' });
    expect(body).toMatchObject({ period: 'CUSTOM', from: '2026-12-01', to: '2026-12-02', netCollections: '-1040.00' });
    expectReport(body, { period: 'CUSTOM', from: '2026-12-01', to: '2026-12-02' });
    expect(Object.keys(body)).toEqual(reportKeyOrder);
  });
});
