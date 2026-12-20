import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  customRangeProblem, downloadReportCsv, formatSignedTaka, loadReportSummary, projectReportSummary, refreshDelay,
  reportExportPath, reportQueryString, reportRefreshMs,
} from '../src/lib/reports';
import { apiRoutes } from './fakeApi';
import contract from './fixtures/reportsContract.json';

// Ticket 50 U-50-F1 and U-50-F2: the report client's query mapping, its strict projection, the echo check, the custom range
// rules, the refresh schedule and the signed money text. The page's behaviour is in ReportsView.test.tsx.
// Ticket 51 U-F1: the export path and `downloadReportCsv` (the media-type, file-name and error rules, one request).

const route = '/api/staff/reports/summary';
const sevenDays = contract.success.lastSevenDays;

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every request is recorded. */
function session(answer: () => Response | Promise<Response>) {
  const api = apiRoutes({ [route]: answer });
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

describe('U-50-F1 query mapping', () => {
  it('sends the preset names, never client dates', () => {
    expect(reportRefreshMs).toBe(240_000);
    for (const period of ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const) {
      expect(reportQueryString({ period })).toBe(contract.requests.queries[period]);
    }
  });

  it('sends from and to for a custom range', () => {
    expect(reportQueryString(contract.requests.custom)).toBe(contract.requests.queries.custom);
  });

  it('reads with one GET to the summary route and returns the projection', async () => {
    const { api, authenticatedFetch } = session(() => Response.json(sevenDays));
    await expect(loadReportSummary({ authenticatedFetch }, { period: 'LAST_7_DAYS' })).resolves.toEqual(sevenDays);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].method).toBe('GET');
    expect(new URL(api.requests[0].url).pathname + new URL(api.requests[0].url).search).toBe(`${route}?period=LAST_7_DAYS`);
  });

  it('reads a custom range with its two dates', async () => {
    const { api, authenticatedFetch } = session(() => Response.json(contract.success.custom));
    await expect(loadReportSummary({ authenticatedFetch }, contract.requests.custom)).resolves.toEqual(contract.success.custom);
    expect(new URL(api.requests[0].url).search).toBe(`?${contract.requests.queries.custom}`);
  });
});

describe('U-50-F1 projection', () => {
  it.each([
    ['a three-digit fraction', contract.success.zeroPeriod],
    ['a six-digit fraction', sevenDays],
    ['a nine-digit fraction', contract.success.negativeNet],
    ['no fraction', contract.success.custom],
  ])('accepts the C3 body with %s and keeps it unchanged', (_name, body) => {
    expect(projectReportSummary(body)).toEqual(body);
  });

  it('accepts keys in any order and an 11-digit amount', () => {
    const reordered = Object.fromEntries(Object.entries(sevenDays).reverse());
    expect(projectReportSummary(reordered)).toEqual(sevenDays);
    const large = { ...sevenDays, originalOrderValue: '99999999999.00', collected: '99999999999.00', netCollections: '99999999999.00',
      refunded: '0.00' };
    expect(projectReportSummary(large)?.originalOrderValue).toBe('99999999999.00');
  });

  it('keeps a negative net as the exact string', () => {
    expect(projectReportSummary(contract.success.negativeNet)?.netCollections).toBe('-1040.00');
  });

  it.each([
    ['a missing key', without(sevenDays, 'refunded')],
    ['an extra key', { ...sevenDays, trackingNumber: 'MW-7K3Q-92XD' }],
    ['an unknown period', { ...sevenDays, period: 'LAST_90_DAYS' }],
    ['a lower-case period', { ...sevenDays, period: 'today' }],
    ['another timezone', { ...sevenDays, timezone: 'UTC' }],
    ['from after to', { ...sevenDays, from: '2026-12-17' }],
    ['a malformed date', { ...sevenDays, from: '10/12/2026' }],
    ['an impossible date', { ...sevenDays, from: '2026-02-30', to: '2026-03-01' }],
    ['an asOf without Z', { ...sevenDays, asOf: '2026-12-16T04:41:07.123456' }],
    ['an asOf with an offset', { ...sevenDays, asOf: '2026-12-16T10:41:07+06:00' }],
    ['an asOf with four fraction digits', { ...sevenDays, asOf: '2026-12-16T04:41:07.1234Z' }],
    ['an asOf that is only a date', { ...sevenDays, asOf: '2026-12-16' }],
    ['a negative count', { ...sevenDays, ordersPlaced: -1 }],
    ['a fractional count', { ...sevenDays, ordersPlaced: 1.5 }],
    ['a count as text', { ...sevenDays, ordersPlaced: '46' }],
    ['money as a number', { ...sevenDays, collected: 41905 }],
    ['money at scale 1', { ...sevenDays, collected: '41905.0' }],
    ['money at scale 3', { ...sevenDays, collected: '41905.000' }],
    ['money with a thousands separator', { ...sevenDays, collected: '41,905.00' }],
    ['money with a leading zero', { ...sevenDays, collected: '041905.00' }],
    ['money with a plus sign', { ...sevenDays, collected: '+41905.00' }],
    ['money in exponent form', { ...sevenDays, collected: '4.19e4' }],
    ['a negative original value', { ...sevenDays, originalOrderValue: '-1.00' }],
    ['a negative collected amount', { ...sevenDays, collected: '-1.00', netCollections: '-2141.00' }],
    ['a negative refunded amount', { ...sevenDays, refunded: '-1.00', netCollections: '41906.00' }],
    ['a net that is not collected minus refunded', { ...sevenDays, netCollections: '39765.01' }],
    ['a net with the wrong sign', { ...contract.success.negativeNet, netCollections: '1040.00' }],
    ['a negative zero net', { ...contract.success.zeroPeriod, netCollections: '-0.00' }],
    ['an array', [sevenDays]],
    ['null', null],
    ['text', 'LAST_7_DAYS'],
  ])('refuses %s', (_name, body) => {
    expect(projectReportSummary(body)).toBeUndefined();
  });
});

describe('U-50-F1 echo and errors', () => {
  const read = (query: Parameters<typeof loadReportSummary>[1], body: unknown, status = 200) => {
    const { api, authenticatedFetch } = session(() => Response.json(body, { status }));
    return { api, result: loadReportSummary({ authenticatedFetch }, query) };
  };

  it.each([
    ['another preset', { period: 'TODAY' as const }, sevenDays],
    ['CUSTOM for a preset request', { period: 'LAST_7_DAYS' as const }, { ...sevenDays, period: 'CUSTOM' }],
    ['a preset for a custom request', contract.requests.custom, { ...contract.success.custom, period: 'LAST_7_DAYS' }],
    ['another from date', contract.requests.custom, { ...contract.success.custom, from: '2026-12-02' }],
    ['another to date', contract.requests.custom, { ...contract.success.custom, to: '2026-12-15' }],
  ])('refuses an answer whose echo differs from the request: %s', async (_name, query, body) => {
    const { api, result } = read(query, body);
    await expect(result).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    expect(api.requests, 'never retried by the client').toHaveLength(1);
  });

  it('accepts a preset answer whatever dates the server resolved', async () => {
    const { result } = read({ period: 'TODAY' }, contract.success.negativeNet);
    await expect(result).resolves.toEqual(contract.success.negativeNet);
  });

  it.each([
    [400, contract.errors.badRequest.body], [401, contract.errors.unauthenticated.body], [403, contract.errors.denied.body],
  ])('turns a %s into the bounded error code and status', async (status, body) => {
    const { api, result } = read({ period: 'TODAY' }, body, status);
    await expect(result).rejects.toEqual(new ApiError(body.code, status));
    expect(api.requests).toHaveLength(1);
  });

  it('does not read the API message into the error', async () => {
    const { result } = read({ period: 'TODAY' }, { ...contract.errors.badRequest.body, message: 'Synthetic leaked text' }, 400);
    await expect(result).rejects.toEqual(new ApiError('INVALID_REQUEST', 400));
  });

  it.each([
    ['a 204', () => new Response(null, { status: 204 })],
    ['text', () => new Response('not json', { status: 200 })],
    ['an empty object', () => Response.json({})],
  ])('treats %s as an invalid response', async (_name, answer) => {
    const { authenticatedFetch } = session(answer);
    await expect(loadReportSummary({ authenticatedFetch }, { period: 'TODAY' })).rejects.toMatchObject({ code: expect.any(String) });
  });
});

describe('U-50-F1 customRangeProblem', () => {
  const today = '2026-12-16';

  it.each([
    ['', '', 'choose'], ['2026-12-01', '', 'choose'], ['', '2026-12-16', 'choose'],
    ['2026-12-10', '2026-12-09', 'order'],
    ['2026-12-10', '2026-12-17', 'future'], ['2026-12-17', '2026-12-17', 'future'],
    ['2025-12-15', '2026-12-16', 'length'], ['2023-12-30', '2024-12-30', 'length'],
  ])('reports %s to %s as %s', (from, to, problem) => {
    expect(customRangeProblem(from, to, today)).toBe(problem);
  });

  it.each([
    ['2026-12-16', '2026-12-16'], ['2026-12-10', '2026-12-16'], ['2026-12-01', '2026-12-01'],
    ['2025-12-16', '2026-12-16'], ['2023-12-31', '2024-12-30'],
  ])('accepts %s to %s, one day and 366 days included', (from, to) => {
    expect(customRangeProblem(from, to, today)).toBeNull();
  });

  it('measures the 366 days inclusively across a leap day and the year end', () => {
    expect(customRangeProblem('2024-01-01', '2024-12-31', '2026-12-16'), '366 days in a leap year').toBeNull();
    expect(customRangeProblem('2023-12-31', '2024-12-31', '2026-12-16'), '367 days').toBe('length');
    expect(customRangeProblem('2025-01-01', '2025-12-31', '2026-12-16'), '365 days').toBeNull();
  });

  it('judges "future" against the date it is given, not the machine clock', () => {
    expect(customRangeProblem('2026-12-17', '2026-12-17', '2026-12-17')).toBeNull();
    expect(customRangeProblem('2026-12-17', '2026-12-17', '2026-12-16')).toBe('future');
  });
});

describe('U-50-F1 refreshDelay', () => {
  it('returns the remainder of the interval, from the start of the previous attempt', () => {
    expect(refreshDelay(1_000, 1_000, 240_000)).toBe(240_000);
    expect(refreshDelay(1_000, 1_000 + 239_000, 240_000)).toBe(1_000);
    expect(refreshDelay(1_000, 1_000 + 100, 240_000)).toBe(239_900);
  });

  it('is 0 when due or overdue', () => {
    expect(refreshDelay(1_000, 241_000, 240_000)).toBe(0);
    expect(refreshDelay(1_000, 241_001, 240_000)).toBe(0);
    expect(refreshDelay(1_000, 30 * 60_000, 240_000)).toBe(0);
  });
});

describe('U-50-F2 formatSignedTaka', () => {
  it.each([
    ['0.00', '৳0.00'], ['0.05', '৳0.05'], ['1040.00', '৳1,040.00'], ['39765.00', '৳39,765.00'],
    ['99999999999.99', '৳99,999,999,999.99'],
  ])('formats %s as %s', (value, text) => {
    expect(formatSignedTaka(value, '৳')).toBe(text);
  });

  it.each([['-1040.00', '−৳1,040.00'], ['-0.01', '−৳0.01'], ['-99999999999.00', '−৳99,999,999,999.00']])(
    'shows %s with the U+2212 minus as text before the symbol: %s', (value, text) => {
      const formatted = formatSignedTaka(value, '৳');
      expect(formatted).toBe(text);
      expect(formatted.codePointAt(0)).toBe(0x2212);
      expect(formatted).not.toContain('-');
    });
});

describe('U-F6 formatSignedTaka by locale (Ticket 65)', () => {
  it.each([
    ['1040.00', '৳১,০৪০.০০'], ['1234567.89', '৳১২,৩৪,৫৬৭.৮৯'], ['0.01', '৳০.০১'],
  ])('bn formats %s as %s', (value, text) => {
    expect(formatSignedTaka(value, '৳', 'bn')).toBe(text);
  });

  it('bn keeps the U+2212 minus before the symbol of a negative amount', () => {
    const formatted = formatSignedTaka('-16.00', '৳', 'bn');
    expect(formatted).toBe('−৳১৬.০০');
    expect(formatted.codePointAt(0)).toBe(0x2212);
  });

  it('en is unchanged with the locale passed and with it omitted', () => {
    for (const value of ['1040.00', '-1040.00', '0.05']) {
      expect(formatSignedTaka(value, '৳', 'en')).toBe(formatSignedTaka(value, '৳'));
    }
    expect(formatSignedTaka('-1040.00', '৳', 'en')).toBe('−৳1,040.00');
  });
});

describe('U-51-F1 report export client', () => {
  const exportRoute = '/api/staff/reports/summary/export';
  const csv = (disposition: string | null, type = 'text/csv; charset=UTF-8') => () => new Response('\uFEFFperiod\r\n', {
    status: 200, headers: { 'Content-Type': type, ...(disposition === null ? {} : { 'Content-Disposition': disposition }) },
  });
  function exporter(answer: () => Response | Promise<Response>) {
    const api = apiRoutes({ [exportRoute]: answer });
    return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
      read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
  }

  it('goes to the export route with exactly the applied query, never extra keys', () => {
    for (const period of ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const) {
      expect(reportExportPath({ period })).toBe(`${exportRoute}?${contract.requests.queries[period]}`);
    }
    expect(reportExportPath(contract.requests.custom)).toBe(`${exportRoute}?${contract.requests.queries.custom}`);
  });

  it('resolves the blob and the server\'s file name for text/csv, with one GET and no Accept header', async () => {
    const { api, authenticatedFetch } = exporter(csv('attachment; filename="medi-wish-report-20261210-20261216.csv"'));
    const file = await downloadReportCsv({ authenticatedFetch }, { period: 'LAST_7_DAYS' });
    expect(file.fileName).toBe('medi-wish-report-20261210-20261216.csv');
    expect([...new Uint8Array(await file.blob.arrayBuffer()).subarray(0, 3)], 'the BOM is kept').toEqual([0xef, 0xbb, 0xbf]);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].method).toBe('GET');
    expect(api.requests[0].headers.get('Accept')).toBeNull();
    expect(new URL(api.requests[0].url).search).toBe('?period=LAST_7_DAYS');
  });

  it.each([
    ['no disposition', null], ['a path in the name', 'attachment; filename="../x.csv"'],
    ['another name', 'attachment; filename="a.csv"'], ['a short date', 'attachment; filename="medi-wish-report-2026-1.csv"'],
    ['another extension', 'attachment; filename="medi-wish-report-20261210-20261216.xlsx"'],
  ])('falls back to a fixed name for %s', async (_name, disposition) => {
    const { authenticatedFetch } = exporter(csv(disposition));
    expect((await downloadReportCsv({ authenticatedFetch }, { period: 'TODAY' })).fileName).toBe('medi-wish-report.csv');
  });

  it.each(['application/json', 'text/html', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])(
    'refuses a 200 that is %s as an invalid response', async (type) => {
      const { authenticatedFetch } = exporter(csv(null, type));
      await expect(downloadReportCsv({ authenticatedFetch }, { period: 'TODAY' })).rejects
        .toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    });

  it('maps a body that cannot be read to REQUEST_FAILED, once', async () => {
    const { api, authenticatedFetch } = exporter(() => {
      const response = csv('attachment; filename="medi-wish-report-20261210-20261216.csv"')();
      response.blob = () => Promise.reject(new TypeError('body stream failed'));
      return response;
    });
    await expect(downloadReportCsv({ authenticatedFetch }, { period: 'TODAY' })).rejects
      .toMatchObject({ code: 'REQUEST_FAILED' });
    expect(api.requests).toHaveLength(1);
  });

  it.each([[contract.errors.badRequest], [contract.errors.unauthenticated], [contract.errors.denied], [contract.errors.internal]])(
    'turns the $status example into a bounded ApiError, once', async ({ status, body }) => {
      const { api, authenticatedFetch } = exporter(() => Response.json(body, { status }));
      await expect(downloadReportCsv({ authenticatedFetch }, { period: 'TODAY' })).rejects.toEqual(new ApiError(body.code, status));
      expect(api.requests).toHaveLength(1);
    });
});
