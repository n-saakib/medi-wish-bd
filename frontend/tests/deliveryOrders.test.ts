import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  loadDeliveryOrders, pickUpDeliveryOrder, projectDeliveryOrder, projectDeliveryOrderPage, projectOutcomeAnswer, recordDelivered,
  recordFailedAttempt,
} from '../src/lib/deliveryOrders';
import { apiErrorResponse, apiRoutes, deliveryOrderBody } from './fakeApi';
import requestContract from './fixtures/cancellationRequestContract.json';
import outcomeContract from './fixtures/deliveryOutcomeContract.json';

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
const listPath = '/api/delivery/orders';
const pickupPath = `${listPath}/${item.id}/pickup`;

describe('Delivery list client (Ticket 40 U-F1)', () => {
  it('reads the OUT_FOR_DELIVERY tab page 2 with only its status and page', async () => {
    const client = session({ [listPath]: () => Response.json(page([], { page: 2, totalItems: 0 })) });
    await loadDeliveryOrders(client, 'OUT_FOR_DELIVERY', 2);
    expect(client.urls()).toEqual(['/api/delivery/orders?status=OUT_FOR_DELIVERY&page=2']);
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
    ['an extra page key', 'READY_FOR_DELIVERY', page([item], { sort: 'newest' })],
  ] as const)('refuses a list page with %s', async (_, status, body) => {
    const client = session({ [listPath]: () => Response.json(body) });
    await expect(loadDeliveryOrders(client, status, 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([
    ['an extra key', { ...item, unitPrice: '27.00' }],
    ['a pickup allowed once Out for delivery', { ...out, pickupAllowed: true }],
    ['a line with a price', { ...item, lines: [{ ...item.lines[0], unitPrice: '27.00' }] }],
    ['no lines', { ...item, lines: [] }],
    ['a bad mobile', { ...item, mobile: '+8801712345678' }],
    ['a bad amount', { ...item, cashToCollect: '71.2' }],
    ['an upper-case id', { ...item, id: item.id.toUpperCase() }],
    ['a previous attempt with an extra key', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z', note: 'x', actor: 'a' } }],
    ['a previous attempt with a bad time', { ...out, previousAttempt: { at: 'yesterday', note: 'x' } }],
    ['a blank previous note', { ...out, previousAttempt: { at: '2026-12-08T08:15:00Z', note: '  ' } }],
    ['a Delivered status in a list item', { ...out, status: 'DELIVERED' }],
  ])('refuses an item with %s', (_, body) => {
    expect(projectDeliveryOrder(body)).toBeUndefined();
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

  it('keeps only the code of a 409 refusal', async () => {
    const client = session({ [pickupPath]: () => apiErrorResponse(409, 'STALE_UPDATE') });
    await expect(pickUpDeliveryOrder(client, item.id, 2)).rejects.toEqual(new ApiError('STALE_UPDATE', 409));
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
    ['the other outcome status', { ...delivered, status: 'FAILED_DELIVERY' }],
    ['the sent version', { ...delivered, version: 3 }],
    ['a later version', { ...delivered, version: 5 }],
    ['pickup allowed', { ...delivered, pickupAllowed: true }],
    ['another Order', { ...delivered, id: item.id }],
  ])('refuses a Delivered answer with %s', async (_, body) => {
    const client = session({ [deliveredPath]: () => Response.json(body) });
    await expect(recordDelivered(client, out.id, 3)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([
    ['no previous attempt', { ...failed, previousAttempt: null }],
  ])('refuses a failed answer with %s', async (_, body) => {
    const client = session({ [failedPath]: () => Response.json(body) });
    await expect(recordFailedAttempt(client, out.id, 3, 'Nobody home')).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('keeps only the code of a 409 refusal for either command', async () => {
    const refusal = () => apiErrorResponse(409, 'STALE_UPDATE');
    const client = session({ [deliveredPath]: refusal, [failedPath]: refusal });
    await expect(recordDelivered(client, out.id, 3)).rejects.toEqual(new ApiError('STALE_UPDATE', 409));
    await expect(recordFailedAttempt(client, out.id, 3, 'x')).rejects.toEqual(new ApiError('STALE_UPDATE', 409));
  });
});

describe('Contract examples', () => {
  it('reads every delivery example unchanged', () => {
    const { deliveryItemOut, deliveryItemFirstAttempt, deliveredAnswer, failedAnswer } = outcomeContract;
    expect(projectDeliveryOrder(deliveryItemOut), 'an item with its previous attempt').toEqual(deliveryItemOut);
    expect(projectDeliveryOrder(deliveryItemFirstAttempt), 'a first attempt').toEqual(deliveryItemFirstAttempt);
    expect(projectOutcomeAnswer(deliveredAnswer, 'DELIVERED', 8), 'the Delivered answer').toEqual(deliveredAnswer);
    expect(projectOutcomeAnswer(failedAnswer, 'FAILED_DELIVERY', 8), 'the Failed answer').toEqual(failedAnswer);
    expect(projectDeliveryOrder(deliveredAnswer), 'Delivered is not a list status').toBeUndefined();
    expect(projectDeliveryOrder(failedAnswer), 'a failed attempt is not a list status').toBeUndefined();

    expect(projectDeliveryOrder(requestContract.deliveryItemRequested)?.cancellationRequested, 'a requested item').toBe(true);
    expect(projectDeliveryOrder(requestContract.deliveryItemPlain)?.cancellationRequested, 'a plain item').toBe(false);
    expect(projectOutcomeAnswer(requestContract.deliveredAnswer, 'DELIVERED', 11), 'Delivered on a requested Order')
      .toEqual(requestContract.deliveredAnswer);
    expect(projectOutcomeAnswer(requestContract.failedAnswer, 'FAILED_DELIVERY', 11), 'Failed on a requested Order')
      .toEqual(requestContract.failedAnswer);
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
    ['a non-boolean flag', { ...out, cancellationRequested: 'true' }],
    ['a flag on a Ready item', { ...item, cancellationRequested: true }],
  ])('refuses an item with %s', (_, body) => {
    expect(projectDeliveryOrder(body)).toBeUndefined();
  });

  it('accepts the Delivered and Failed answers on a requested Order with the flag false, and refuses it true', () => {
    expect(projectOutcomeAnswer({ ...out, status: 'DELIVERED', version: 4 }, 'DELIVERED', 3)?.cancellationRequested).toBe(false);
    expect(projectOutcomeAnswer({ ...out, status: 'FAILED_DELIVERY', version: 4, previousAttempt: { at: '2026-12-09T08:00:00Z', note: 'No answer' } },
      'FAILED_DELIVERY', 3)?.cancellationRequested).toBe(false);
    expect(projectOutcomeAnswer({ ...out, status: 'DELIVERED', version: 4, cancellationRequested: true }, 'DELIVERED', 3)).toBeUndefined();
  });
});
