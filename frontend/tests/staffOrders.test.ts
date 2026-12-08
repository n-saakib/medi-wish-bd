import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  confirmStaffOrder, loadStaffOrderDetail, loadStaffOrderPage, projectStaffOrderDetail, projectStaffOrderPage,
} from '../src/lib/staffOrders';
import { apiErrorResponse, apiRoutes, staffOrderBody, staffOrderItem } from './fakeApi';

type Routes = Parameters<typeof apiRoutes>[0];

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every path, query and body is recorded. */
function session(routes: Routes) {
  const api = apiRoutes(routes);
  return {
    api,
    urls: () => api.requests.map((request) => { const url = new URL(request.url); return `${url.pathname}${url.search}`; }),
    authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
      read(await api.fetch(new URL(path, 'https://api.example.test'), init)),
  };
}

const detail = staffOrderBody(1);
const item = staffOrderItem(detail);
const confirmed = { ...detail, version: 1, status: 'CONFIRMED',
  history: [...detail.history, { status: 'CONFIRMED', at: '2026-12-06T10:00:00Z', actor: 'owner.admin' }] };
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, page: 0, size: 20, totalItems: items.length, ...extra });
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const detailPath = `/api/staff/orders/${detail.id}`;

describe('Staff Order requests (U-F1)', () => {
  it.each([
    ['PLACED', 0, '/api/staff/orders?status=PLACED&page=0'],
    ['CONFIRMED', 2, '/api/staff/orders?status=CONFIRMED&page=2'],
    ['ALL', 1, '/api/staff/orders?page=1'],
  ] as const)('reads the %s tab page %i with only its status and page', async (filter, number, url) => {
    const client = session({ '/api/staff/orders': () => Response.json(page([], { page: number, totalItems: 0 })) });
    await loadStaffOrderPage(client, filter, number);
    expect(client.urls()).toEqual([url]);
    expect(client.api.requests[0].method).toBe('GET');
  });

  it('keeps only the contract keys of a queue item', async () => {
    const client = session({ '/api/staff/orders': () => Response.json(page([item])) });
    await expect(loadStaffOrderPage(client, 'PLACED', 0)).resolves.toEqual({ items: [item], page: 0, size: 20, totalItems: 1 });
  });

  it.each([
    ['another page number', 'ALL', page([item], { page: 1 })],
    ['fewer items than its count', 'ALL', page([item], { totalItems: 2 })],
    ['a Confirmed Order on the Placed tab', 'PLACED', page([{ ...item, status: 'CONFIRMED' }])],
  ] as const)('refuses a queue page with %s', async (_, filter, body) => {
    const client = session({ '/api/staff/orders': () => Response.json(body) });
    await expect(loadStaffOrderPage(client, filter, 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('reads details by id, and notFound for a 404 or, without a request, a malformed id', async () => {
    const client = session({ [detailPath]: () => Response.json(detail) });
    await expect(loadStaffOrderDetail(client, detail.id)).resolves.toEqual({ kind: 'found', order: detail });
    const notFound = apiErrorResponse(404, 'NOT_FOUND');
    const missing = session({ [detailPath]: () => notFound });
    await expect(loadStaffOrderDetail(missing, detail.id)).resolves.toEqual({ kind: 'notFound' });
    expect(notFound.bodyUsed).toBe(true);
    const none = session({});
    for (const id of ['not-a-uuid', detail.id.toUpperCase(), '../orders', '']) {
      await expect(loadStaffOrderDetail(none, id)).resolves.toEqual({ kind: 'notFound' });
    }
    expect(none.api.requests).toHaveLength(0);
  });

  it('refuses details for another Order id', async () => {
    const client = session({ [detailPath]: () => Response.json(staffOrderBody(2)) });
    await expect(loadStaffOrderDetail(client, detail.id)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('confirms with a JSON body of exactly the version and reads the Confirmed detail', async () => {
    const client = session({ [`${detailPath}/confirm`]: () => Response.json(confirmed) });
    await expect(confirmStaffOrder(client, detail.id, 0)).resolves.toMatchObject({ status: 'CONFIRMED', version: 1 });
    const [request] = client.api.requests;
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(await request.text()).toBe('{"version":0}');
  });

  it.each([[409, 'STALE_UPDATE'], [404, 'NOT_FOUND'], [403, 'ACCESS_DENIED']])('keeps only the code of a %i confirm refusal',
    async (status, code) => {
      const client = session({ [`${detailPath}/confirm`]: () => apiErrorResponse(status, code) });
      await expect(confirmStaffOrder(client, detail.id, 0)).rejects.toMatchObject({ code, status });
    });

  it('accepts a 50-line detail of maximum-length 3-byte names over 64 KiB and refuses one over 128 KiB', async () => {
    const line = { ...detail.lines[0], name: 'অ'.repeat(160), genericName: 'গ'.repeat(200), saleUnit: 'স'.repeat(80) };
    const large = { ...detail, lines: Array.from({ length: 50 }, () => line) };
    expect(new TextEncoder().encode(JSON.stringify(large)).length).toBeGreaterThan(64 * 1024);
    await expect(loadStaffOrderDetail(session({ [detailPath]: () => Response.json(large) }), detail.id))
      .resolves.toMatchObject({ kind: 'found' });
    const padded = session({ [detailPath]: () => new Response(`${JSON.stringify(large)}${' '.repeat(128 * 1024)}`) });
    await expect(loadStaffOrderDetail(padded, detail.id)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('Staff Order projections (U-F1)', () => {
  it('accepts a Confirmed, reviewed guest Order with a deleted actor', () => {
    const body = { ...confirmed, orderType: 'GUEST', review: 'PENDING',
      lines: [{ ...detail.lines[0], genericName: null, requiresReview: true }],
      history: [detail.history[0], { ...confirmed.history[1], actor: null }] };
    expect(projectStaffOrderDetail(body)).toEqual(body);
  });

  it('accepts an ONLINE Order in the queue and the detail, still not collected (Ticket 27, U-F5)', () => {
    expect(projectStaffOrderPage(page([{ ...item, paymentMethod: 'ONLINE' }]))?.items[0].paymentMethod).toBe('ONLINE');
    const online = { ...detail, payment: { method: 'ONLINE', state: 'NOT_COLLECTED' } };
    expect(projectStaffOrderDetail(online)).toEqual(online);
  });

  it.each([
    ['an extra page key', page([item], { sort: 'placedAt' })],
    ['an extra item key', page([{ ...item, mobile: '01712345678' }])],
    ['a missing item key', page([without(item, 'review')])],
    ['another type', page([{ ...item, orderType: 'STAFF' }])],
    ['another status', page([{ ...item, status: 'CANCELLED' }])],
    ['another review state', page([{ ...item, review: 'APPROVED' }])],
    ['an unknown payment', page([{ ...item, paymentMethod: 'CARD' }])],
    ['bad money', page([{ ...item, total: '71.2' }])],
  ])('refuses a queue page with %s', (_, body) => {
    expect(projectStaffOrderPage(body)).toBeUndefined();
  });

  it.each([
    ['an extra key', { ...detail, customer: { username: 'sana' } }],
    ['a missing key', without(detail, 'version')],
    ['a negative version', { ...detail, version: -1 }],
    ['a collected payment', { ...detail, payment: { method: 'COD', state: 'COLLECTED' } }],
    ['an unknown payment method', { ...detail, payment: { method: 'CARD', state: 'NOT_COLLECTED' } }],
    ['an extra payment key', { ...detail, payment: { ...detail.payment, reference: 'x' } }],
    ['no lines', { ...detail, lines: [] }],
    ['a missing line key', { ...detail, lines: [without(detail.lines[0], 'requiresReview')] }],
    ['a non-boolean review flag', { ...detail, lines: [{ ...detail.lines[0], requiresReview: 'false' }] }],
    ['an over-long generic name', { ...detail, lines: [{ ...detail.lines[0], genericName: 'G'.repeat(201) }] }],
    ['quantity 100', { ...detail, lines: [{ ...detail.lines[0], quantity: 100 }] }],
    ['no history', { ...detail, history: [] }],
    ['a history not starting with the placement', { ...detail, history: [confirmed.history[1]] }],
    ['an extra history key', { ...detail, history: [{ ...detail.history[0], note: 'x' }] }],
    ['an over-long actor', { ...detail, history: [detail.history[0], { ...confirmed.history[1], actor: 'a'.repeat(51) }] }],
    ['51 history entries', { ...detail, history: Array.from({ length: 51 }, () => detail.history[0]) }],
    ['an extra delivery key', { ...detail, delivery: { ...detail.delivery, email: 'x@example.test' } }],
  ])('refuses details with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });
});
