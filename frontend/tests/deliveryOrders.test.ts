import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  deliveryStatuses, loadDeliveryOrders, pickUpDeliveryOrder, projectDeliveryOrder, projectDeliveryOrderPage, projectOutcomeAnswer,
  recordDelivered, recordFailedAttempt,
} from '../src/lib/deliveryOrders';
import { apiErrorResponse, apiRoutes, deliveryOrderBody } from './fakeApi';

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

const item = deliveryOrderBody(1);
const out = { ...deliveryOrderBody(2), version: 3, status: 'OUT_FOR_DELIVERY', pickupAllowed: false };
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, page: 0, size: 20, totalItems: items.length, ...extra });
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const listPath = '/api/delivery/orders';
const pickupPath = `${listPath}/${item.id}/pickup`;

describe('Delivery list client (Ticket 40 U-F1)', () => {
  it.each([
    ['READY_FOR_DELIVERY', 0, '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0'],
    ['OUT_FOR_DELIVERY', 2, '/api/delivery/orders?status=OUT_FOR_DELIVERY&page=2'],
  ] as const)('reads the %s tab page %i with only its status and page', async (status, number, url) => {
    const client = session({ [listPath]: () => Response.json(page([], { page: number, totalItems: 0 })) });
    await loadDeliveryOrders(client, status, number);
    expect(client.urls()).toEqual([url]);
    expect(client.api.requests[0].method).toBe('GET');
  });

  it('keeps exactly the D14 keys: no prices, review detail or customer account', async () => {
    const client = session({ [listPath]: () => Response.json(page([item, { ...item, id: out.id, pickupAllowed: false }])) });
    const loaded = await loadDeliveryOrders(client, 'READY_FOR_DELIVERY', 0);
    expect(loaded.items).toEqual([item, { ...item, id: out.id, pickupAllowed: false }]);
    expect(Object.keys(loaded.items[0]).sort()).toEqual(['addressLine', 'cancellationRequested', 'cashToCollect', 'city', 'id', 'lines', 'mobile',
      'pickupAllowed', 'previousAttempt', 'recipientName', 'status', 'trackingNumber', 'version']);
  });

  it.each([
    ['another page number', 'READY_FOR_DELIVERY', page([item], { page: 1 })],
    ['fewer items than its count', 'READY_FOR_DELIVERY', page([item], { totalItems: 2 })],
    ['an On the way Order on the Ready tab', 'READY_FOR_DELIVERY', page([out])],
    ['a Ready Order on the On the way tab', 'OUT_FOR_DELIVERY', page([item])],
    ['an extra page key', 'READY_FOR_DELIVERY', page([item], { sort: 'newest' })],
  ] as const)('refuses a list page with %s', async (_, status, body) => {
    const client = session({ [listPath]: () => Response.json(body) });
    await expect(loadDeliveryOrders(client, status, 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([
    ['an extra key', { ...item, unitPrice: '27.00' }],
    ['a missing key', without(item, 'cashToCollect')],
    ['a pickup allowed once Out for delivery', { ...out, pickupAllowed: true }],
    ['another status', { ...item, status: 'CONFIRMED' }],
    ['a line with a price', { ...item, lines: [{ ...item.lines[0], unitPrice: '27.00' }] }],
    ['no lines', { ...item, lines: [] }],
    ['a bad mobile', { ...item, mobile: '+8801712345678' }],
    ['a bad amount', { ...item, cashToCollect: '71.2' }],
    ['an upper-case id', { ...item, id: item.id.toUpperCase() }],
    ['no previousAttempt key', without(item, 'previousAttempt')],
    ['a previous attempt without a note', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z' } }],
    ['a previous attempt with an extra key', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z', note: 'x', actor: 'a' } }],
    ['a previous attempt with a bad time', { ...out, previousAttempt: { at: 'yesterday', note: 'x' } }],
    ['a blank previous note', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z', note: '  ' } }],
    ['a 501-character previous note', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z', note: 'x'.repeat(501) } }],
    ['a previous note with a control character', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z', note: 'a\tb' } }],
    ['a Delivered status in a list item', { ...out, status: 'DELIVERED' }],
  ])('refuses an item with %s', (_, body) => {
    expect(projectDeliveryOrder(body)).toBeUndefined();
  });

  it('lists To deliver before Ready to pick up (D17)', () => {
    expect(deliveryStatuses).toEqual(['OUT_FOR_DELIVERY', 'READY_FOR_DELIVERY']);
  });

  it('keeps a previous attempt: its time and its note, line feed included', () => {
    const previousAttempt = { at: '2026-12-08T08:15:00Z', note: 'Nobody home\nCalled twice' };
    expect(projectDeliveryOrder({ ...out, previousAttempt })).toMatchObject({ previousAttempt });
  });

  it('refuses a page with more items than its size', () => {
    expect(projectDeliveryOrderPage(page([item, item], { size: 1 }))).toBeUndefined();
  });
});

describe('Pickup client (Ticket 40 U-F1)', () => {
  it('posts a JSON body of exactly the version and reads the picked-up item', async () => {
    const client = session({ [pickupPath]: () => Response.json({ ...item, version: 3, status: 'OUT_FOR_DELIVERY', pickupAllowed: false }) });
    await expect(pickUpDeliveryOrder(client, item.id, 2)).resolves.toMatchObject({ status: 'OUT_FOR_DELIVERY', version: 3 });
    const [request] = client.api.requests;
    expect(client.urls()).toEqual([pickupPath]);
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(await request.text()).toBe('{"version":2}');
  });

  it.each([[409, 'STALE_UPDATE'], [404, 'NOT_FOUND'], [403, 'ACCESS_DENIED']])('keeps only the code of a %i refusal',
    async (status, code) => {
      const client = session({ [pickupPath]: () => apiErrorResponse(status, code) });
      await expect(pickUpDeliveryOrder(client, item.id, 2)).rejects.toEqual(new ApiError(code, status));
    });

  it('refuses an answer for another Order', async () => {
    const client = session({ [pickupPath]: () => Response.json(out) });
    await expect(pickUpDeliveryOrder(client, item.id, 2)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});

describe('Outcome clients (Ticket 41 U-F3)', () => {
  const sent = { ...out, previousAttempt: null };
  const deliveredPath = `${listPath}/${out.id}/delivered`;
  const failedPath = `${listPath}/${out.id}/failed`;
  const delivered = { ...sent, status: 'DELIVERED', version: 4 };
  const failed = { ...sent, status: 'FAILED_DELIVERY', version: 4, previousAttempt: { at: '2026-12-09T08:00:00Z', note: 'Nobody home' } };

  it('posts exactly the version for Delivered and reads the Delivered item at the next version', async () => {
    const client = session({ [deliveredPath]: () => Response.json(delivered) });
    await expect(recordDelivered(client, out.id, 3)).resolves.toMatchObject({ status: 'DELIVERED', version: 4, pickupAllowed: false });
    const [request] = client.api.requests;
    expect([request.method, request.headers.get('Content-Type'), await request.text()]).toEqual(['POST', 'application/json', '{"version":3}']);
  });

  it('posts exactly the version and note for a failed attempt and reads the Failed item with its previous attempt', async () => {
    const client = session({ [failedPath]: () => Response.json(failed) });
    await expect(recordFailedAttempt(client, out.id, 3, 'Nobody home')).resolves
      .toMatchObject({ status: 'FAILED_DELIVERY', previousAttempt: { note: 'Nobody home' } });
    expect(await client.api.requests[0].text()).toBe('{"version":3,"note":"Nobody home"}');
  });

  it.each([
    ['a list status', { ...delivered, status: 'OUT_FOR_DELIVERY' }],
    ['the other outcome status', { ...delivered, status: 'FAILED_DELIVERY' }],
    ['the sent version', { ...delivered, version: 3 }],
    ['a later version', { ...delivered, version: 5 }],
    ['pickup allowed', { ...delivered, pickupAllowed: true }],
    ['another Order', { ...delivered, id: item.id }],
    ['an extra key', { ...delivered, note: 'x' }],
  ])('refuses a Delivered answer with %s', async (_, body) => {
    const client = session({ [deliveredPath]: () => Response.json(body) });
    await expect(recordDelivered(client, out.id, 3)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([
    ['the Delivered status', { ...failed, status: 'DELIVERED' }],
    ['no previous attempt', { ...failed, previousAttempt: null }],
    ['the sent version', { ...failed, version: 3 }],
  ])('refuses a failed answer with %s', async (_, body) => {
    const client = session({ [failedPath]: () => Response.json(body) });
    await expect(recordFailedAttempt(client, out.id, 3, 'Nobody home')).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([[400, 'INVALID_REQUEST'], [404, 'NOT_FOUND'], [409, 'STALE_UPDATE'], [403, 'ACCESS_DENIED']])(
    'keeps only the code of a %i refusal for either command', async (status, code) => {
      const client = session({ [deliveredPath]: () => apiErrorResponse(status, code), [failedPath]: () => apiErrorResponse(status, code) });
      await expect(recordDelivered(client, out.id, 3)).rejects.toEqual(new ApiError(code, status));
      await expect(recordFailedAttempt(client, out.id, 3, 'x')).rejects.toEqual(new ApiError(code, status));
    });
});

describe('Cancellation requested flag (Ticket 43 U-F5)', () => {
  const requested = { ...out, cancellationRequested: true };

  it('reads the flag true on an Out for delivery item and false otherwise', () => {
    expect(projectDeliveryOrder(requested)?.cancellationRequested).toBe(true);
    expect(projectDeliveryOrder(out)?.cancellationRequested).toBe(false);
    expect(projectDeliveryOrder(item)?.cancellationRequested).toBe(false);
  });

  it.each([
    ['a missing flag', without(out, 'cancellationRequested')],
    ['a non-boolean flag', { ...out, cancellationRequested: 'true' }],
    ['a flag on a Ready item', { ...item, cancellationRequested: true }],
    ['a flag on a Failed item', { ...out, status: 'FAILED_DELIVERY', cancellationRequested: true }],
  ])('refuses an item with %s', (_, body) => {
    expect(projectDeliveryOrder(body)).toBeUndefined();
  });

  it('accepts the Delivered and Failed answers on a requested Order with the flag false, and refuses it true', () => {
    expect(projectOutcomeAnswer({ ...out, status: 'DELIVERED', version: 4 }, 'DELIVERED', 3)?.cancellationRequested).toBe(false);
    expect(projectOutcomeAnswer({ ...out, status: 'FAILED_DELIVERY', version: 4, previousAttempt: { at: '2026-12-09T08:00:00Z', note: 'No answer' } },
      'FAILED_DELIVERY', 3)?.cancellationRequested).toBe(false);
    expect(projectOutcomeAnswer({ ...out, status: 'DELIVERED', version: 4, cancellationRequested: true }, 'DELIVERED', 3)).toBeUndefined();
  });

  it('carries the key, false, in the pickup answer', async () => {
    const client = session({ [pickupPath]: () => Response.json({ ...out, id: item.id, version: 3 }) });
    expect((await pickUpDeliveryOrder(client, item.id, 2)).cancellationRequested).toBe(false);
  });
});
