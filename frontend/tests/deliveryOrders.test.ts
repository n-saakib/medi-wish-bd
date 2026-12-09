import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  loadDeliveryOrders, pickUpDeliveryOrder, projectDeliveryOrder, projectDeliveryOrderPage,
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
    expect(Object.keys(loaded.items[0]).sort()).toEqual(['addressLine', 'cashToCollect', 'city', 'id', 'lines', 'mobile',
      'pickupAllowed', 'recipientName', 'status', 'trackingNumber', 'version']);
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
  ])('refuses an item with %s', (_, body) => {
    expect(projectDeliveryOrder(body)).toBeUndefined();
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
