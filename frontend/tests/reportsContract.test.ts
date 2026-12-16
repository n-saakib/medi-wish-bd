import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { loadReportSummary, projectReportSummary, reportQueryString } from '../src/lib/reports';
import { apiRoutes } from './fakeApi';
import contract from './fixtures/reportsContract.json';

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every request is recorded. */
function session(answer: () => Response) {
  const api = apiRoutes({ [contract.requests.route]: answer });
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

describe('U-50-F5 contract examples (Impl C2, C3 and C4)', () => {
  it('maps every request example to its query string', () => {
    for (const period of contract.requests.presets as ('TODAY' | 'LAST_7_DAYS' | 'LAST_30_DAYS')[]) {
      expect(reportQueryString({ period })).toBe(contract.requests.queries[period]);
    }
    expect(reportQueryString(contract.requests.custom)).toBe(contract.requests.queries.custom);
  });

  it.each(Object.entries(contract.success))('reads the %s success body unchanged, with the C3 key order', (_name, body) => {
    expect(Object.keys(body)).toEqual(['period', 'from', 'to', 'timezone', 'asOf', 'ordersPlaced', 'originalOrderValue',
      'collected', 'refunded', 'netCollections']);
    expect(projectReportSummary(body)).toEqual(body);
  });

  it('reads the negative-net example as a signed string, not clamped', () => {
    expect(projectReportSummary(contract.success.negativeNet)?.netCollections).toBe('-1040.00');
    expect(projectReportSummary(contract.success.zeroPeriod)).toMatchObject({ ordersPlaced: 0, netCollections: '0.00' });
  });

  it.each([
    ['LAST_7_DAYS', { period: 'LAST_7_DAYS' as const }, contract.success.lastSevenDays],
    ['a custom range', contract.requests.custom, contract.success.custom],
  ])('loads %s through a session and returns the C3 body', async (_name, query, body) => {
    const { api, authenticatedFetch } = session(() => Response.json(body));
    await expect(loadReportSummary({ authenticatedFetch }, query)).resolves.toEqual(body);
    expect(new URL(api.requests[0].url).pathname).toBe(contract.requests.route);
  });

  it.each([
    [contract.errors.badRequest], [contract.errors.unauthenticated], [contract.errors.denied],
  ])('turns the $status example into a bounded ApiError', async ({ status, body }) => {
    const { authenticatedFetch } = session(() => Response.json(body, { status }));
    await expect(loadReportSummary({ authenticatedFetch }, { period: 'TODAY' })).rejects.toEqual(new ApiError(body.code, status));
  });
});
