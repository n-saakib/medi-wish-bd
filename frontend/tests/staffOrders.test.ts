import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  confirmStaffOrder, loadStaffOrderDetail, loadStaffOrderPage, projectGuestPasswordResult, projectStaffOrderDetail,
  projectStaffOrderPage, regenerateGuestPassword, type GuestPasswordCommand,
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

// The shared fixture is an ACCOUNT Order; Ticket 45 adds `guestAccess`, which is null for it.
const detail = { ...staffOrderBody(1), guestAccess: null as { credentialVersion: number } | null };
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
    const client = session({ [detailPath]: () => Response.json({ ...staffOrderBody(2), guestAccess: null }) });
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
    const body = { ...confirmed, orderType: 'GUEST', review: 'PENDING', guestAccess: { credentialVersion: 1 },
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

describe('Guest access projection (Ticket 45)', () => {
  const guest = { ...detail, orderType: 'GUEST', guestAccess: { credentialVersion: 1 } };

  it('accepts exactly the credential version of a guest Order and null for an account Order', () => {
    expect(projectStaffOrderDetail(guest)?.guestAccess).toEqual({ credentialVersion: 1 });
    expect(projectStaffOrderDetail({ ...guest, guestAccess: { credentialVersion: 2_147_483_647 } })?.guestAccess)
      .toEqual({ credentialVersion: 2_147_483_647 });
    expect(projectStaffOrderDetail(detail)?.guestAccess).toBeNull();
  });

  it.each([
    ['a guest Order without access', { ...guest, guestAccess: null }],
    ['an account Order with access', { ...detail, guestAccess: { credentialVersion: 1 } }],
    ['an extra access key', { ...guest, guestAccess: { credentialVersion: 1, passwordHash: 'x' } }],
    ['a missing access key', { ...guest, guestAccess: {} }],
    ['version 0', { ...guest, guestAccess: { credentialVersion: 0 } }],
    ['a fractional version', { ...guest, guestAccess: { credentialVersion: 1.5 } }],
    ['a string version', { ...guest, guestAccess: { credentialVersion: '1' } }],
    ['a missing guestAccess key', without(guest, 'guestAccess')],
  ])('refuses details with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });
});

describe('Guest password regeneration (Ticket 45)', () => {
  const commandId = '0b7d5a1e-3c2f-4a6b-9d8e-1f2a3b4c5d6e';
  const command: GuestPasswordCommand = {
    commandId, credentialVersion: 3, methods: ['PRODUCTS', 'CALLBACK'], outcome: 'VERIFIED', note: 'Caller named the products.',
  };
  const answer = { commandId, outcome: 'VERIFIED', recordedAt: '2026-12-08T09:00:00Z', credentialVersion: 4,
    password: 'ABCD-EFGH-JKMN', replayed: false };
  const path = `${detailPath}/guest-password`;

  it('shows the password only for a fresh verified answer in the Crockford form', () => {
    expect(projectGuestPasswordResult(answer)).toEqual(answer);
  });

  it.each([
    ['a replayed verified answer', { ...answer, password: null, replayed: true }],
    ['a not-verified answer', { ...answer, outcome: 'NOT_VERIFIED', password: null }],
  ])('accepts %s only without a password', (_, body) => {
    expect(projectGuestPasswordResult(body)).toEqual(body);
  });

  it.each([
    ['a fresh verified answer without a password', { ...answer, password: null }],
    ['a lowercase password', { ...answer, password: 'abcd-efgh-jkmn' }],
    ['a password with an excluded letter', { ...answer, password: 'ABCD-EFGH-JKMU' }],
    ['a password without dashes', { ...answer, password: 'ABCDEFGHJKMN' }],
    ['a short password', { ...answer, password: 'ABCD-EFGH' }],
    ['a replayed answer with a password', { ...answer, replayed: true }],
    ['a not-verified answer with a password', { ...answer, outcome: 'NOT_VERIFIED' }],
    ['another outcome', { ...answer, outcome: 'PENDING' }],
    ['an extra key', { ...answer, note: 'x' }],
    ['a missing key', without(answer, 'replayed')],
    ['a bad command id', { ...answer, commandId: 'not-a-uuid' }],
    ['a bad instant', { ...answer, recordedAt: 'yesterday' }],
    ['version 0', { ...answer, credentialVersion: 0 }],
    ['a non-boolean replay flag', { ...answer, replayed: 'false' }],
  ])('refuses %s', (_, body) => {
    expect(projectGuestPasswordResult(body)).toBeUndefined();
  });

  it('posts a JSON body of exactly the five command keys and reads the answer', async () => {
    const client = session({ [path]: () => Response.json(answer) });
    await expect(regenerateGuestPassword(client, detail.id, command)).resolves.toEqual(answer);
    const [request] = client.api.requests;
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(client.urls()).toEqual([path]);
    const body = JSON.parse(await request.text()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['commandId', 'credentialVersion', 'methods', 'note', 'outcome']);
    expect(body).toEqual(command);
  });

  it('accepts an answer whose command id differs only in case', async () => {
    const client = session({ [path]: () => Response.json({ ...answer, commandId: commandId.toUpperCase() }) });
    await expect(regenerateGuestPassword(client, detail.id, command)).resolves.toMatchObject({ password: 'ABCD-EFGH-JKMN' });
  });

  it.each([[409, 'STALE_UPDATE'], [404, 'NOT_FOUND'], [403, 'ACCESS_DENIED'], [500, 'INTERNAL_ERROR']])(
    'keeps only the code of a %i refusal', async (status, code) => {
      const client = session({ [path]: () => apiErrorResponse(status, code) });
      await expect(regenerateGuestPassword(client, detail.id, command)).rejects.toMatchObject({ code, status });
    });

  it('refuses an answer for another command id', async () => {
    const other = '11111111-2222-4333-8444-555555555555';
    const client = session({ [path]: () => Response.json({ ...answer, commandId: other }) });
    await expect(regenerateGuestPassword(client, detail.id, command)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('refuses a malformed answer', async () => {
    const client = session({ [path]: () => Response.json({ ...answer, password: null }) });
    await expect(regenerateGuestPassword(client, detail.id, command)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});
