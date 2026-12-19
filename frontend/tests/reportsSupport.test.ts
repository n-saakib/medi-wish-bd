import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import contract from './fixtures/reportsContract.json';
import {
  captureExports, countReportExports, countReportReads, displayFigures, dhakaInstant, downloadReport, emptyReportDays,
  expectedDelta, expectExportHeaders, expectNoneOf, expectReport, expectReportCsv, failExports, isReportExport,
  isReportRead, lastFullWeek, loosely, moveDeliveredTo, noDownload, parseReportCsv, presetDates, reportCopy, reportCsvHeader,
  reportDelta, reportExportFileName, reportKeyOrder, reportMoney, reportQueryString, reportRequestCounter, reportRoutes,
  reportUnits, shiftOrderTo, syntheticReportBody, type CounterTarget, type ReportBody,
} from './browser/reportsSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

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

// Ticket 51: the export helpers. The ITs and browser specs trust them to say what a report file must look like: a reader
// that accepted a second data row, a missing BOM or a changed header would let a widened export pass, a figure check that
// ignored the net's sign or the time rule would let a wrong file pass, and a `noDownload` that read its count before the
// failure was shown would pass vacuously.

const csvText = contract.export.csv;
const csvBytes = (text = csvText) => Buffer.from(text, 'utf8');
const negativeNet: ReportBody = { ...contract.success.negativeNet };
const generatedAt = Date.parse('2026-12-16T10:41:07+06:00');
const row = () => parseReportCsv(csvBytes());
const without = (text: string, part: string) => text.replace(part, '');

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

  it('builds the attachment name from the resolved dates', () => {
    expect(reportExportFileName('2026-12-10', '2026-12-16')).toBe('medi-wish-report-20261210-20261216.csv');
    expect(reportExportFileName('2026-12-16', '2026-12-16')).toBe(contract.export.fileName);
  });

  it('keeps the CSV example escaped: BOM and CRLF are in the string itself, with a negative net', () => {
    expect(csvText.startsWith('\uFEFF')).toBe(true);
    expect(csvText.split('\r\n')).toHaveLength(3);
    expect(csvText.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    expect(csvBytes().subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(row().netCollections).toBe('-1040.00');
  });

  it('keeps the 500 example as a bounded envelope', () => {
    expect(contract.errors.internal.status).toBe(500);
    expect(Object.keys(contract.errors.internal.body)).toEqual(['code', 'message', 'requestId']);
    expect(contract.errors.internal.body.code).toBe('INTERNAL_ERROR');
  });
});

describe('U-51-F5 parseReportCsv', () => {
  it('returns the one data row keyed by the header, cells as text', () => {
    expect(Object.keys(row())).toEqual([...reportCsvHeader]);
    expect(row()).toEqual({
      period: 'TODAY', from: '2026-12-16', to: '2026-12-16', timezone: 'Asia/Dhaka',
      generatedAt: '2026-12-16T10:41:07+06:00', dataAsOf: '2026-12-16T10:41:07+06:00', ordersPlaced: '0',
      originalOrderValue: '0.00', collected: '0.00', refunded: '1040.00', netCollections: '-1040.00',
    });
  });

  it.each([
    ['a missing BOM', (text: string) => text.slice(1)],
    ['LF-only records', (text: string) => text.replaceAll('\r\n', '\n')],
    ['a missing data row', (text: string) => text.slice(0, text.indexOf('\r\n') + 2)],
    ['a second data row', (text: string) => `${text}${text.slice(text.indexOf('\r\n') + 2)}`],
    ['a changed header', (text: string) => text.replace('netCollections', 'net')],
    ['a reordered header', (text: string) => text.replace('period,from,', 'from,period,')],
    ['a removed column', (text: string) => text.replace(',netCollections', '').replace(',-1040.00', '')],
    ['an added column', (text: string) => text.replace('netCollections', 'netCollections,customer').replace('-1040.00', '-1040.00,x')],
    ['a label/value layout', () => '\uFEFFfield,value\r\nperiod,TODAY\r\n'],
    ['a data row of another length', (text: string) => text.replace('-1040.00', '-1040.00,extra')],
    ['no content after the BOM', () => '\uFEFF'],
  ])('refuses %s', (_name, change) => {
    expect(() => parseReportCsv(csvBytes(change(csvText)))).toThrow();
  });

  it('keeps a quoted cell in its own column', () => {
    const quoted = csvText.replace('Asia/Dhaka', '"Asia,Dhaka"');
    expect(parseReportCsv(csvBytes(quoted)).timezone).toBe('Asia,Dhaka');
  });
});

describe('U-51-F5 expectReportCsv', () => {
  const window = { from: generatedAt - 500, to: generatedAt + 500 };

  it('accepts the file that equals its summary and meets the time rule', () => {
    expect(() => expectReportCsv(row(), negativeNet, { window, changedAt: generatedAt - 2000 })).not.toThrow();
    expect(() => expectReportCsv(row(), negativeNet)).not.toThrow();
  });

  it.each([
    ['another figure', { ordersPlaced: 1 }], ['another refunded', { refunded: '1041.00', netCollections: '-1041.00' }],
    ['a net with the wrong sign', { netCollections: '1040.00' }], ['another period', { period: 'LAST_7_DAYS' }],
    ['another from', { from: '2026-12-15' }], ['another to', { to: '2026-12-17' }],
  ])('refuses %s against the summary', (_name, change) => {
    expect(() => expectReportCsv(row(), { ...negativeNet, ...change })).toThrow();
  });

  it('refuses a file whose own net is not collected minus refunded, another timezone and a bad time form', () => {
    expect(() => expectReportCsv({ ...row(), netCollections: '-1040.01' }, { ...negativeNet, netCollections: '-1040.01' })).toThrow();
    expect(() => expectReportCsv({ ...row(), timezone: 'UTC' }, negativeNet)).toThrow();
    expect(() => expectReportCsv({ ...row(), generatedAt: '2026-12-16T04:41:07Z' }, negativeNet)).toThrow();
    expect(() => expectReportCsv({ ...row(), dataAsOf: '2026-12-16T10:41:07.123+06:00' }, negativeNet)).toThrow();
    expect(() => expectReportCsv({ ...row(), dataAsOf: '2026-12-16T10:41+06:00' }, negativeNet)).toThrow();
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
  const bytes = csvBytes();
  const headers = {
    'content-type': 'text/csv; charset=UTF-8', 'content-disposition': `attachment; filename="${contract.export.fileName}"`,
    'content-length': String(bytes.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'x-request-id': '4f1c2a9e-7b3d-4e58-9a61-0c2d8b7e5f17',
  };

  it('accepts the headers of an export and returns the attachment name', () => {
    expect(expectExportHeaders(headers, bytes)).toBe(contract.export.fileName);
    expect(expectExportHeaders({ ...headers, 'content-type': 'TEXT/CSV;charset=utf-8' }, bytes), 'Tomcat may drop the space').toBe(
      contract.export.fileName);
  });

  it.each([
    ['another type', { 'content-type': 'application/json' }], ['no charset', { 'content-type': 'text/csv' }],
    ['an inline file', { 'content-disposition': `inline; filename="${contract.export.fileName}"` }],
    ['another file name', { 'content-disposition': 'attachment; filename="report.csv"' }],
    ['a wrong length', { 'content-length': '5' }], ['a cached answer', { 'cache-control': 'max-age=60' }],
    ['no nosniff', { 'x-content-type-options': '' }], ['no request id', { 'x-request-id': '' }],
  ])('refuses %s', (_name, change) => {
    expect(() => expectExportHeaders({ ...headers, ...change }, bytes)).toThrow();
  });

  it('refuses a body of 1 KB or more', () => {
    const big = Buffer.alloc(1024, 'a');
    expect(() => expectExportHeaders({ ...headers, 'content-length': '1024' }, big)).toThrow();
  });
});

describe('U-51-F5 countReportExports', () => {
  it('counts answers with a status other than 401, from an offset', () => {
    const entries = [{ status: 401 }, { status: 200 }, { status: 500 }, { status: 401 }, { status: 200 }];
    expect(countReportExports(entries)).toBe(3);
    expect(countReportExports(entries, 2)).toBe(2);
    expect(countReportExports([{ status: 401 }])).toBe(0);
    expect(countReportExports([])).toBe(0);
  });
});

/** A page with only the listener and route hooks the export helpers use. */
function fakePage() {
  const listeners = new Map<string, Set<(argument: unknown) => void>>();
  const routes: { matcher: (url: URL) => boolean; handler: (route: unknown) => Promise<unknown> }[] = [];
  const page = {
    on: vi.fn((event: string, listener: (argument: unknown) => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    }),
    off: vi.fn((event: string, listener: (argument: unknown) => void) => { listeners.get(event)?.delete(listener); }),
    route: vi.fn(async (matcher: (url: URL) => boolean, handler: (route: unknown) => Promise<unknown>) => {
      routes.push({ matcher, handler });
    }),
    unroute: vi.fn(async (matcher: unknown) => {
      const index = routes.findIndex((entry) => entry.matcher === matcher);
      if (index >= 0) routes.splice(index, 1);
    }),
    waitForEvent: vi.fn(),
  };
  return {
    page: page as unknown as Page, mock: page, routes, listeners,
    emit: (event: string, argument: unknown) => listeners.get(event)?.forEach((listener) => listener(argument)),
  };
}

describe('U-51-F5 noDownload', () => {
  it('passes when no download starts before the fixed signal, and removes its listener', async () => {
    const { page, listeners } = fakePage();
    const order: string[] = [];
    await noDownload(page, async () => { order.push('action'); }, async () => { order.push('settled'); });
    expect(order).toEqual(['action', 'settled']);
    expect(listeners.get('download')?.size ?? 0).toBe(0);
  });

  it('fails when a download starts before the signal, and still removes its listener', async () => {
    const { page, emit, listeners } = fakePage();
    await expect(noDownload(page, async () => emit('download', {}), async () => undefined)).rejects.toThrow('no file');
    expect(listeners.get('download')?.size ?? 0).toBe(0);
  });

  it('reads the count only after the signal resolved, so a late download still fails', async () => {
    const { page, emit } = fakePage();
    await expect(noDownload(page, async () => undefined, async () => { emit('download', {}); })).rejects.toThrow('no file');
  });

  it('removes its listener when the action throws', async () => {
    const { page, listeners } = fakePage();
    await expect(noDownload(page, async () => { throw new Error('click failed'); }, async () => undefined))
      .rejects.toThrow('click failed');
    expect(listeners.get('download')?.size ?? 0).toBe(0);
  });
});

describe('U-51-F5 failExports', () => {
  const routeOf = (method: string) => {
    const calls = { fulfill: [] as Record<string, unknown>[], abort: [] as string[], fallback: 0 };
    const route = {
      request: () => ({ method: () => method }),
      fulfill: async (options: Record<string, unknown>) => { calls.fulfill.push(options); },
      abort: async (code: string) => { calls.abort.push(code); },
      fallback: async () => { calls.fallback += 1; },
    };
    return { route, calls };
  };

  it('answers the next export a bounded 500 once, then lets the rest pass', async () => {
    const { page, routes } = fakePage();
    const stop = await failExports(page, 500);
    expect(routes[0].matcher(new URL(`${apiUrl}${reportRoutes.export}?period=TODAY`))).toBe(true);
    expect(routes[0].matcher(new URL(`${apiUrl}${reportRoutes.summary}?period=TODAY`)), 'a summary read is not an export').toBe(false);
    const first = routeOf('GET');
    await routes[0].handler(first.route);
    expect(first.calls.fulfill).toHaveLength(1);
    expect(first.calls.fulfill[0].status).toBe(500);
    expect(JSON.parse(first.calls.fulfill[0].body as string)).toMatchObject({ code: 'INTERNAL_ERROR' });
    const second = routeOf('GET');
    await routes[0].handler(second.route);
    expect(second.calls.fallback).toBe(1);
    await stop();
    expect(routes).toHaveLength(0);
  });

  it('aborts, counts only GETs and honours the times', async () => {
    const { page, routes } = fakePage();
    await failExports(page, 'abort', 2);
    const preflight = routeOf('OPTIONS');
    await routes[0].handler(preflight.route);
    expect(preflight.calls.fallback, 'a preflight passes and costs nothing').toBe(1);
    const a = routeOf('GET');
    const b = routeOf('GET');
    const c = routeOf('GET');
    for (const entry of [a, b, c]) await routes[0].handler(entry.route);
    expect([a, b, c].map((entry) => entry.calls.abort.length)).toEqual([1, 1, 0]);
    expect(c.calls.fallback).toBe(1);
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

describe('U-51-F5 downloadReport', () => {
  const downloadOf = (text: string, name: string) => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'report-csv-')), 'download');
    writeFileSync(file, Buffer.from(text, 'utf8'));
    return { path: async () => file, suggestedFilename: () => name };
  };

  it('returns the suggested file name beside the strictly parsed row', async () => {
    const { page, mock } = fakePage();
    mock.waitForEvent.mockResolvedValue(downloadOf(csvText, contract.export.fileName));
    const click = vi.fn(async () => undefined);
    const saved = await downloadReport(page, click);
    expect(click).toHaveBeenCalledOnce();
    expect(saved.fileName).toBe(contract.export.fileName);
    expect(saved.row).toEqual(row());
  });

  it('refuses a file that is not the one-row export', async () => {
    const { page, mock } = fakePage();
    mock.waitForEvent.mockResolvedValue(downloadOf(without(csvText, '\uFEFF'), contract.export.fileName));
    await expect(downloadReport(page, async () => undefined)).rejects.toThrow('BOM');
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
