import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { loadStaffMostSold, projectStaffMostSold } from '../src/lib/mostSold';
import { apiRoutes } from './fakeApi';
import contract from './fixtures/mostSoldContract.json';

// Ticket 49 U-F2 (impl 11.1, C3): the staff Most Sold client's request and its strict projection of the C2 body. The public
// projection is in storefront.test.ts; the card's states are in MostSoldCard.test.tsx.

const route = '/api/staff/most-sold';
const calculated = contract.staff.calculated;
const item = calculated.items[0];

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every request is recorded. */
function session(answer: () => Response | Promise<Response>) {
  const api = apiRoutes({ [route]: answer });
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}
type Body = Record<string, unknown> & { items: Record<string, unknown>[] };
/** A deep copy of the calculated body changed by `change`. */
function changed(change: (body: Body) => void): Body {
  const body = JSON.parse(JSON.stringify(calculated)) as Body;
  change(body);
  return body;
}
const rows = (count: number, units = (index: number) => 100 - index) => Array.from({ length: count }, (_, index) => ({
  ...item, productId: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(index).padStart(2, '0')}`, units: units(index),
}));

describe('U-F2 request', () => {
  it('names the route and reads with one GET and no query string', async () => {
    expect(contract.routes.staff).toBe(route);
    const { api, authenticatedFetch } = session(() => Response.json(calculated));
    await expect(loadStaffMostSold({ authenticatedFetch })).resolves.toEqual(calculated);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].method).toBe('GET');
    expect(new URL(api.requests[0].url).pathname).toBe(route);
    expect(new URL(api.requests[0].url).search).toBe('');
  });

  it.each([
    ['400', contract.errors.badRequest], ['401', contract.errors.unauthenticated], ['403', contract.errors.denied],
  ])('turns the %s example into a bounded ApiError and never retries it', async (_name, { status, body }) => {
    const { api, authenticatedFetch } = session(() => Response.json(body, { status }));
    await expect(loadStaffMostSold({ authenticatedFetch })).rejects.toEqual(new ApiError(body.code, status));
    expect(api.requests).toHaveLength(1);
  });

  it.each([
    ['a body that does not pass the projection', () => Response.json(changed((body) => { body.items = rows(3, () => 0); }))],
    ['a 204', () => new Response(null, { status: 204 })],
    ['text', () => new Response('not json', { status: 200 })],
  ])('treats %s as an invalid response', async (_name, answer) => {
    const { authenticatedFetch } = session(answer);
    await expect(loadStaffMostSold({ authenticatedFetch })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('U-F2 projection (C3)', () => {
  it.each(Object.entries(contract.staff))('reads the %s example unchanged', (_name, body) => {
    expect(projectStaffMostSold(body)).toEqual(body);
  });

  it('keeps the rows in API order and accepts equal units (a tie) and a single row', () => {
    expect(projectStaffMostSold(changed((body) => { body.items = rows(2, () => 7); }))?.items.map((row) => row.units)).toEqual([7, 7]);
    expect(projectStaffMostSold(changed((body) => { body.items = rows(1); }))?.items).toHaveLength(1);
  });

  it('accepts twelve rows and refuses thirteen', () => {
    expect(projectStaffMostSold(changed((body) => { body.items = rows(12); }))?.items).toHaveLength(12);
    expect(projectStaffMostSold(changed((body) => { body.items = rows(13); }))).toBeUndefined();
  });

  it.each([
    ['zero', 0], ['negative', -1], ['fractional', 1.5], ['text', '3'], ['null', null], ['not finite', Number.POSITIVE_INFINITY],
  ])('refuses %s units', (_name, units) => {
    expect(projectStaffMostSold(changed((body) => { body.items[1].units = units; }))).toBeUndefined();
  });

  it('refuses units that increase down the list', () => {
    expect(projectStaffMostSold(changed((body) => { body.items = rows(3, (index) => [5, 9, 3][index]); }))).toBeUndefined();
  });

  it.each([
    ['only calculatedAt null', { calculatedAt: null }],
    ['only windowStart null', { windowStart: null }],
    ['only windowEnd null', { windowEnd: null }],
    ['calculatedAt set alone', { windowStart: null, windowEnd: null }],
  ])('refuses a partial null set: %s', (_name, patch) => {
    expect(projectStaffMostSold({ ...calculated, ...patch })).toBeUndefined();
  });

  it('refuses a windowEnd earlier than windowStart', () => {
    expect(projectStaffMostSold({ ...calculated, windowStart: '2026-12-19', windowEnd: '2026-11-20' })).toBeUndefined();
  });

  it.each([
    ['29 days inclusive', '2026-11-21', '2026-12-19'],
    ['31 days inclusive', '2026-11-19', '2026-12-19'],
    ['a single day', '2026-12-19', '2026-12-19'],
  ])('refuses a window that is not exactly 30 inclusive days: %s', (_name, windowStart, windowEnd) => {
    expect(projectStaffMostSold({ ...calculated, windowStart, windowEnd })).toBeUndefined();
  });

  it('accepts exactly 30 inclusive days across a month, a year and a leap day', () => {
    for (const [windowStart, windowEnd] of [['2026-12-14', '2027-01-12'], ['2028-02-01', '2028-03-01'], ['2026-11-13', '2026-12-12']]) {
      expect(projectStaffMostSold({ ...calculated, windowStart, windowEnd })).toMatchObject({ windowStart, windowEnd });
    }
  });

  it.each([
    ['a missing name', 'name', undefined], ['an empty name', 'name', ''], ['a non-UUID id', 'productId', 'abc'],
    ['a missing Sale Unit', 'saleUnit', undefined],
  ])('refuses a row with %s', (_name, key, value) => {
    expect(projectStaffMostSold(changed((body) => { body.items[0][key] = value; }))).toBeUndefined();
  });

  it.each([
    ['an impossible date', '2026-02-30'], ['a date with a time', '2026-12-19T00:00:00Z'], ['text', 'yesterday'],
  ])('refuses %s as a window date', (_name, value) => {
    expect(projectStaffMostSold({ ...calculated, windowEnd: value })).toBeUndefined();
  });

  it('refuses a calculatedAt that is not a UTC instant, and a non-object body', () => {
    expect(projectStaffMostSold({ ...calculated, calculatedAt: '2026-12-19 21:00' })).toBeUndefined();
    expect(projectStaffMostSold({ ...calculated, calculatedAt: 12 })).toBeUndefined();
    for (const body of [null, [], 'x', 3, undefined]) expect(projectStaffMostSold(body)).toBeUndefined();
    expect(projectStaffMostSold({ ...calculated, items: 'x' })).toBeUndefined();
  });
});
