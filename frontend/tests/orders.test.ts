import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  cancelOrder, isOrderId, loadOrderDetail, loadOrderPage, orderStatusChipClass, progressSteps, projectOrderDetail, projectOrderPage,
  projectTrackedOrder, requestRefund, type OrderStatus,
} from '../src/lib/orders';
import { apiErrorResponse, apiRoutes, orderDetailBody, optionFor, orderRoutes } from './fakeApi';

type Routes = Parameters<typeof apiRoutes>[0];

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every path and query is recorded. */
function session(routes: Routes) {
  const api = apiRoutes(routes);
  return {
    api,
    urls: () => api.requests.map((request) => new URL(request.url)),
    authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
      read(await api.fetch(new URL(path, 'https://api.example.test'), init)),
  };
}

const detail = orderDetailBody(1);
const listItem = { id: detail.id, trackingNumber: detail.trackingNumber, status: 'PLACED', placedAt: detail.placedAt, total: '71.25' };
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, page: 0, size: 20, totalItems: items.length, ...extra });
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

describe('Ticket 40 statuses', () => {
  it.each(['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'])('accepts a %s Order in the list, the detail and tracking', (status) => {
    expect(projectOrderPage(page([{ ...listItem, status }]))?.items[0].status).toBe(status);
    expect(projectOrderDetail({ ...detail, status, cancellation: optionFor(status) })?.status).toBe(status);
    expect(projectTrackedOrder(without({ ...detail, status, cancellation: optionFor(status) }, 'id'))?.status).toBe(status);
  });
});

describe('Order history requests (U-F1)', () => {
  it('reads one page by its number only, through the session', async () => {
    const orders = Array.from({ length: 23 }, (_, index) => orderDetailBody(index + 1));
    const client = session(orderRoutes(orders));
    const second = await loadOrderPage(client, 1);
    expect(client.urls().map((url) => `${url.pathname}${url.search}`)).toEqual(['/api/user/me/orders?page=1']);
    expect(client.api.requests[0].method).toBe('GET');
    expect(second).toEqual({ items: orders.slice(20).map((order) => expect.objectContaining({ id: order.id })), page: 1, size: 20, totalItems: 23 });
    expect(second.items[0]).toEqual({ id: orders[20].id, trackingNumber: orders[20].trackingNumber, status: 'PLACED', placedAt: orders[20].placedAt, total: '71.25' });
  });

  it('reads details by the Order id; no Tracking Number enters a path', async () => {
    const client = session(orderRoutes([detail]));
    await expect(loadOrderDetail(client, detail.id)).resolves.toEqual({ kind: 'found', order: detail });
    expect(client.urls().map((url) => `${url.pathname}${url.search}`)).toEqual([`/api/user/me/orders/${detail.id}`]);
    expect(client.urls().some((url) => url.href.includes(detail.trackingNumber))).toBe(false);
  });

  it('answers notFound without a request for a malformed id', async () => {
    const client = session({});
    for (const id of ['not-a-uuid', detail.id.toUpperCase(), `{${detail.id}}`, detail.id.replaceAll('-', ''), '../orders', '']) {
      expect(isOrderId(id)).toBe(false);
      await expect(loadOrderDetail(client, id)).resolves.toEqual({ kind: 'notFound' });
    }
    expect(client.api.requests).toHaveLength(0);
  });

  it('reads a 404 as notFound and keeps only the code of other failures', async () => {
    const notFound = apiErrorResponse(404, 'NOT_FOUND');
    const client = session({ [`/api/user/me/orders/${detail.id}`]: () => notFound });
    await expect(loadOrderDetail(client, detail.id)).resolves.toEqual({ kind: 'notFound' });
    expect(notFound.bodyUsed, 'the 404 body is read to its end, not left pending').toBe(true);
    const failing = session({ '/api/user/me/orders': () => apiErrorResponse(500, 'INTERNAL_ERROR') });
    await expect(loadOrderPage(failing, 0)).rejects.toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
  });

  it('refuses a page answer for another page number', async () => {
    const client = session({ '/api/user/me/orders': () => Response.json(page([listItem], { page: 1 })) });
    await expect(loadOrderPage(client, 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([
    ['no items while Orders exist', 0, page([], { totalItems: 5 })],
    ['more items than Orders', 0, page([listItem, listItem], { totalItems: 1 })],
    ['fewer items than a full page', 0, page([listItem], { totalItems: 21 })],
    ['items past the last Order', 1, page([listItem], { page: 1, totalItems: 20 })],
  ])('refuses a page whose items disagree with its count: %s', async (_, number, body) => {
    const client = session({ '/api/user/me/orders': () => Response.json(body) });
    await expect(loadOrderPage(client, number)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('accepts an empty page past the last Order', async () => {
    const client = session({ '/api/user/me/orders': () => Response.json(page([], { page: 3, totalItems: 20 })) });
    await expect(loadOrderPage(client, 3)).resolves.toEqual({ items: [], page: 3, size: 20, totalItems: 20 });
  });

  it('refuses details for another Order id', async () => {
    const other = orderDetailBody(2);
    const client = session({ [`/api/user/me/orders/${detail.id}`]: () => Response.json(other) });
    await expect(loadOrderDetail(client, detail.id)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('accepts a 50-line detail over 16 KiB (64 KiB bound) and refuses a larger body', async () => {
    const line = { name: 'N'.repeat(160), saleUnit: 'S'.repeat(80), quantity: 99, originalQuantity: 99, unitPrice: '27.00', lineTotal: '2673.00' };
    const large = { ...detail, lines: Array.from({ length: 50 }, () => line) };
    expect(JSON.stringify(large).length).toBeGreaterThan(16 * 1024);
    const client = session({ [`/api/user/me/orders/${detail.id}`]: () => Response.json(large) });
    await expect(loadOrderDetail(client, detail.id)).resolves.toMatchObject({ kind: 'found', order: { lines: expect.any(Array) } });
    const padded = session({ [`/api/user/me/orders/${detail.id}`]: () => new Response(`${JSON.stringify(large)}${' '.repeat(64 * 1024)}`) });
    await expect(loadOrderDetail(padded, detail.id)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('Ticket 41 statuses (U-F1)', () => {
  it.each(['FAILED_DELIVERY', 'DELIVERED', 'RETURNED'])('accepts a %s Order in the list, the detail and tracking', (status) => {
    expect(projectOrderPage(page([{ ...listItem, status }]))?.items[0].status).toBe(status);
    expect(projectOrderDetail({ ...detail, status, cancellation: optionFor(status) })?.status).toBe(status);
    expect(projectTrackedOrder(without({ ...detail, status, cancellation: optionFor(status) }, 'id'))?.status).toBe(status);
  });

  it.each([
    ['PLACED', 'chip chip-info'], ['CONFIRMED', 'chip chip-info'], ['READY_FOR_DELIVERY', 'chip chip-info'],
    ['OUT_FOR_DELIVERY', 'chip chip-info'], ['FAILED_DELIVERY', 'chip chip-warn'], ['DELIVERED', 'chip chip-success'],
    ['RETURNED', 'chip chip-danger'], ['CANCELLED', 'chip chip-danger'],
  ] as [OrderStatus, string][])('gives a %s Order the chip class "%s"', (status, expected) => {
    expect(orderStatusChipClass(status)).toBe(expected);
  });

  it.each([
    ['PLACED', ['current', 'todo', 'todo', 'todo', 'todo']],
    ['CONFIRMED', ['done', 'current', 'todo', 'todo', 'todo']],
    ['READY_FOR_DELIVERY', ['done', 'done', 'current', 'todo', 'todo']],
    ['OUT_FOR_DELIVERY', ['done', 'done', 'done', 'current', 'todo']],
    ['FAILED_DELIVERY', ['done', 'done', 'done', 'current', 'todo']],
    ['DELIVERED', ['done', 'done', 'done', 'done', 'done']],
    ['CANCELLED', null],
    ['RETURNED', null],
  ] as [OrderStatus, string[] | null][])('gives %s the tracker states %j (D21, OD7)', (status, expected) => {
    expect(progressSteps(status)).toEqual(expected);
  });
});

describe('Order history projections (U-F1)', () => {
  it.each(['2026-12-06T09:15:30Z', '2026-12-06T09:15:30.123Z', '2026-12-06T09:15:30.123456Z'])('accepts placedAt %s', (placedAt) => {
    expect(projectOrderPage(page([{ ...listItem, placedAt }]))?.items[0].placedAt).toBe(placedAt);
    expect(projectOrderDetail({ ...detail, placedAt })?.placedAt).toBe(placedAt);
  });

  it('accepts a Cancelled Order in the list and the details (Ticket 37 U-F4)', () => {
    expect(projectOrderPage(page([{ ...listItem, status: 'CANCELLED' }]))?.items[0].status).toBe('CANCELLED');
    expect(projectOrderDetail({ ...detail, status: 'CANCELLED', cancellation: optionFor('CANCELLED') })?.status).toBe('CANCELLED');
  });

  it('accepts a Confirmed Order in the list and the details (Ticket 34, U-F4)', () => {
    expect(projectOrderPage(page([{ ...listItem, status: 'CONFIRMED' }]))?.items[0].status).toBe('CONFIRMED');
    expect(projectOrderDetail({ ...detail, status: 'CONFIRMED', cancellation: optionFor('CONFIRMED') })?.status).toBe('CONFIRMED');
  });

  it('accepts an empty history', () => {
    expect(projectOrderPage(page([]))).toEqual({ items: [], page: 0, size: 20, totalItems: 0 });
  });

  it.each([
    ['an extra page key', page([listItem], { sort: 'placedAt' })],
    ['a missing page key', without(page([listItem]), 'totalItems')],
    ['an extra item key', page([{ ...listItem, actions: [] }])],
    ['a missing item key', page([without(listItem, 'total')])],
    ['an upper-case id', page([{ ...listItem, id: listItem.id.toUpperCase() }])],
    ['a bad Tracking Number', page([{ ...listItem, trackingNumber: 'MW-IIII-0000' }])],
    ['another status', page([{ ...listItem, status: 'SHIPPED' }])],
    ['bad money', page([{ ...listItem, total: '71.2' }])],
    ['a bad instant', page([{ ...listItem, placedAt: 'yesterday' }])],
    ['more items than the size', page(Array.from({ length: 3 }, () => listItem), { size: 2 })],
  ])('refuses a list page with %s', (_, body) => {
    expect(projectOrderPage(body)).toBeUndefined();
  });

  it.each([
    ['an extra key', { ...detail, actions: [] }],
    ['a missing key', without(detail, 'delivery')],
    ['an upper-case id', { ...detail, id: detail.id.toUpperCase() }],
    ['a bad Tracking Number', { ...detail, trackingNumber: 'MW-7K3Q' }],
    ['another status', { ...detail, status: 'SHIPPED' }],
    ['another payment', { ...detail, paymentMethod: 'ONLINE' }],
    ['no lines', { ...detail, lines: [] }],
    ['51 lines', { ...detail, lines: Array.from({ length: 51 }, () => detail.lines[0]) }],
    ['quantity 0', { ...detail, lines: [{ ...detail.lines[0], quantity: 0 }] }],
    ['quantity 100', { ...detail, lines: [{ ...detail.lines[0], quantity: 100 }] }],
    ['an over-long name', { ...detail, lines: [{ ...detail.lines[0], name: 'N'.repeat(161) }] }],
    ['an extra line key', { ...detail, lines: [{ ...detail.lines[0], genericName: 'Paracetamol' }] }],
    ['bad line money', { ...detail, lines: [{ ...detail.lines[0], lineTotal: '54' }] }],
    ['an extra summary key', { ...detail, summary: { ...detail.summary, revisedTotal: '71.25' } }],
    ['bad summary money', { ...detail, summary: { ...detail.summary, total: '-1.00' } }],
    ['a bad mobile', { ...detail, delivery: { ...detail.delivery, mobile: '+8801712345678' } }],
    ['an unsafe address', { ...detail, delivery: { ...detail.delivery, addressLine: 'House 12\nRoad 5' } }],
  ])('refuses details with %s', (_, body) => {
    expect(projectOrderDetail(body)).toBeUndefined();
  });
});

describe('customer cancellation (Ticket 38 U-F3)', () => {
  const cancelled = { ...detail, status: 'CANCELLED', cancellation: 'NONE' };

  it.each([
    ['PLACED', ['SELF_SERVICE', 'SUPPORT']], ['CONFIRMED', ['SELF_SERVICE', 'SUPPORT']],
    ['READY_FOR_DELIVERY', ['SELF_SERVICE', 'SUPPORT']], ['OUT_FOR_DELIVERY', ['SUPPORT']],
    ['FAILED_DELIVERY', ['SUPPORT']], ['DELIVERED', ['NONE']], ['RETURNED', ['NONE']], ['CANCELLED', ['NONE']],
  ])('accepts only the options that fit a %s Order', (status, fitting) => {
    for (const cancellation of ['SELF_SERVICE', 'SUPPORT', 'NONE']) {
      expect(projectOrderDetail({ ...detail, status, cancellation }) !== undefined, `${status} ${cancellation}`)
        .toBe(fitting.includes(cancellation));
    }
  });

  it('refuses a missing, unknown or version-carrying shape', () => {
    expect(projectOrderDetail(without(detail, 'cancellation'))).toBeUndefined();
    expect(projectOrderDetail({ ...detail, cancellation: 'CANCEL' })).toBeUndefined();
    expect(projectOrderDetail({ ...detail, version: 1 })).toBeUndefined();
    expect(projectTrackedOrder(without({ ...detail, version: 1 }, 'id'))).toBeUndefined();
  });

  it('posts an empty JSON object to the Order id path, without a version, and reads the Cancelled detail', async () => {
    const client = session({ [`/api/user/me/orders/${detail.id}/cancel`]: () => Response.json(cancelled) });
    await expect(cancelOrder(client, detail.id)).resolves.toEqual({ kind: 'found', order: cancelled });
    const [request] = client.api.requests;
    expect([request.method, new URL(request.url).pathname, request.headers.get('Content-Type')])
      .toEqual(['POST', `/api/user/me/orders/${detail.id}/cancel`, 'application/json']);
    expect(await request.clone().text()).toBe('{}');
  });

  it('answers notFound for a 404 and without a request for a malformed id; keeps a 409 as a bounded error', async () => {
    const missing = session({ [`/api/user/me/orders/${detail.id}/cancel`]: () => apiErrorResponse(404, 'NOT_FOUND') });
    await expect(cancelOrder(missing, detail.id)).resolves.toEqual({ kind: 'notFound' });
    const none = session({});
    await expect(cancelOrder(none, 'not-a-uuid')).resolves.toEqual({ kind: 'notFound' });
    expect(none.api.requests).toHaveLength(0);
    const stale = session({ [`/api/user/me/orders/${detail.id}/cancel`]: () => apiErrorResponse(409, 'STALE_UPDATE') });
    await expect(cancelOrder(stale, detail.id)).rejects.toMatchObject({ code: 'STALE_UPDATE', status: 409 });
  });

  it('refuses an answer for another Order or an unfitting option', async () => {
    const other = session({ [`/api/user/me/orders/${detail.id}/cancel`]: () => Response.json({ ...cancelled, id: orderDetailBody(2).id }) });
    await expect(cancelOrder(other, detail.id)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    const odd = session({ [`/api/user/me/orders/${detail.id}/cancel`]: () => Response.json({ ...cancelled, cancellation: 'SELF_SERVICE' }) });
    await expect(cancelOrder(odd, detail.id)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('tracked Order projection (Ticket 30 U-F1)', () => {
  const { id, ...tracked } = detail;

  it('reads exactly the detail keys without id, as the account projection reads them with it', () => {
    expect(projectTrackedOrder(tracked)).toEqual(tracked);
    expect(projectOrderDetail(detail)).toEqual(detail);
    expect(projectOrderDetail(tracked)).toBeUndefined();
    expect(id).toBe(detail.id);
  });

  it('accepts a Cancelled tracked Order (Ticket 37 U-F4)', () => {
    expect(projectTrackedOrder({ ...tracked, status: 'CANCELLED', cancellation: optionFor('CANCELLED') })?.status).toBe('CANCELLED');
  });

  it('accepts a Confirmed tracked Order (Ticket 34 @cross-30-34)', () => {
    expect(projectTrackedOrder({ ...tracked, status: 'CONFIRMED', cancellation: optionFor('CONFIRMED') })?.status).toBe('CONFIRMED');
  });

  it.each([
    ['an id', { ...tracked, id: detail.id }],
    ['an extra key', { ...tracked, note: 'x' }],
    ['a missing key', without(tracked, 'delivery')],
    ['another status', { ...tracked, status: 'SHIPPED' }],
    ['no lines', { ...tracked, lines: [] }],
    ['51 lines', { ...tracked, lines: Array.from({ length: 51 }, () => tracked.lines[0]) }],
    ['bad money', { ...tracked, summary: { ...tracked.summary, total: '71.2' } }],
  ])('refuses %s', (_, body) => {
    expect(projectTrackedOrder(body)).toBeUndefined();
  });
});

describe('Revised Order contents (Ticket 39 U-F2)', () => {
  const revisedLines = [{ ...detail.lines[0], quantity: 1, originalQuantity: 2, lineTotal: '27.00' }];
  const revisedSummary = { ...detail.summary, items: '27.00', total: '44.25', originalTotal: '71.25' };

  it('reads a reduced line and a removed line with the original quantity and total', () => {
    const removed = { ...detail.lines[0], quantity: 0, originalQuantity: 2, lineTotal: '0.00' };
    const read = projectOrderDetail({ ...detail, lines: [revisedLines[0], removed], summary: revisedSummary });
    expect(read?.lines.map((line) => [line.quantity, line.originalQuantity, line.lineTotal])).toEqual([[1, 2, '27.00'], [0, 2, '0.00']]);
    expect(read?.summary.originalTotal).toBe('71.25');
    expect(projectTrackedOrder(without({ ...detail, lines: revisedLines, summary: revisedSummary }, 'id'))?.summary.total).toBe('44.25');
  });

  it.each([
    ['a missing original quantity', { ...detail, lines: [without(detail.lines[0], 'originalQuantity')] }],
    ['a quantity above the original', { ...detail, lines: [{ ...detail.lines[0], quantity: 3 }] }],
    ['a removed line with a line total', { ...detail, lines: [{ ...detail.lines[0], quantity: 0 }] }],
    ['a missing original total', { ...detail, summary: without(detail.summary, 'originalTotal') }],
    ['an original total below the total', { ...detail, summary: { ...detail.summary, originalTotal: '1.00' } }],
    ['an extra summary key', { ...detail, summary: { ...detail.summary, refund: '0.00' } }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectOrderDetail(body)).toBeUndefined();
  });
});
describe('Customer payment and refund request (Ticket 35 U-F1, Ticket 36 A4)', () => {
  const refund = (over: Record<string, unknown> = {}) => ({ state: 'REQUESTED', amount: null, reason: 'Box arrived damaged',
    decisionReason: null, requestedAt: '2026-12-14T04:10:00Z', earlierRejectionReason: null, refundedOn: null, ...over });
  const payment = (over: Record<string, unknown> = {}) => ({ paid: '1040.00', refunded: '0.00', canRequestRefund: false,
    refund: refund(), ...over });
  const refunded = (over: Record<string, unknown> = {}) => refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13',
    ...over });
  const withPayment = (value: unknown) => ({ ...detail, payment: value });

  it('reads an unpaid Order, a paid one that may ask, and every request state', () => {
    expect(projectOrderDetail(detail)?.payment).toEqual({ paid: null, refunded: '0.00', canRequestRefund: false, refund: null });
    expect(projectOrderDetail(withPayment(payment({ canRequestRefund: true, refund: null })))?.payment.canRequestRefund).toBe(true);
    expect(projectOrderDetail(withPayment(payment()))?.payment.refund?.state).toBe('REQUESTED');
    expect(projectOrderDetail(withPayment(payment({ refund: refund({ state: 'APPROVED', amount: '200.00' }) })))?.payment.refund)
      .toMatchObject({ state: 'APPROVED', amount: '200.00' });
    const rejected = refund({ state: 'REJECTED', decisionReason: 'Seal intact.' });
    expect(projectOrderDetail(withPayment(payment({ refund: rejected, canRequestRefund: true })))?.payment.refund?.decisionReason)
      .toBe('Seal intact.');
  });

  it('reads the two paid null shapes of a request that outlived a void, and the earlier rejection of an excess request', () => {
    expect(projectOrderDetail(withPayment(payment({ paid: null })))?.payment).toMatchObject({ paid: null });
    expect(projectOrderDetail(withPayment(payment({ paid: null, refund: refund({ state: 'REJECTED', decisionReason: 'No.' }) })))?.payment.paid)
      .toBeNull();
    const excess = refund({ reason: null, earlierRejectionReason: 'Seal intact.' });
    expect(projectOrderDetail(withPayment(payment({ refund: excess })))?.payment.refund?.earlierRejectionReason).toBe('Seal intact.');
  });

  it.each([
    ['no payment', () => without(detail, 'payment')],
    ['an extra payment key', () => withPayment({ ...payment(), reference: 'x' })],
    ['a payment without canRequestRefund', () => withPayment(without(payment(), 'canRequestRefund'))],
    ['a non-boolean canRequestRefund', () => withPayment(payment({ canRequestRefund: 'true' }))],
    ['bad money in paid', () => withPayment(payment({ paid: '1040' }))],
    ['a request with an extra key', () => withPayment(payment({ refund: { ...refund(), actor: 'x' } }))],
    ['a request without earlierRejectionReason', () => withPayment(payment({ refund: without(refund(), 'earlierRejectionReason') }))],
    ['an unknown state', () => withPayment(payment({ refund: refund({ state: 'PENDING_REVIEW' }) }))],
    ['canRequestRefund while unpaid', () => withPayment(payment({ paid: null, canRequestRefund: true, refund: null }))],
    ['canRequestRefund over a pending request', () => withPayment(payment({ canRequestRefund: true }))],
    ['canRequestRefund over an approved request', () => withPayment(payment({ canRequestRefund: true,
      refund: refund({ state: 'APPROVED', amount: '200.00' }) }))],
    ['an approved request without an amount', () => withPayment(payment({ refund: refund({ state: 'APPROVED' }) }))],
    ['an amount on a requested one', () => withPayment(payment({ refund: refund({ amount: '200.00' }) }))],
    ['an approved amount above paid', () => withPayment(payment({ refund: refund({ state: 'APPROVED', amount: '1040.01' }) }))],
    ['an approved amount of zero', () => withPayment(payment({ refund: refund({ state: 'APPROVED', amount: '0.00' }) }))],
    ['an approved request while unpaid', () => withPayment(payment({ paid: null, refund: refund({ state: 'APPROVED', amount: '1.00' }) }))],
    ['a rejection without a decision reason', () => withPayment(payment({ refund: refund({ state: 'REJECTED' }) }))],
    ['a decision reason on a requested one', () => withPayment(payment({ refund: refund({ decisionReason: 'No.' }) }))],
    ['an earlier rejection on a rejected request', () => withPayment(payment({ refund: refund({ state: 'REJECTED', decisionReason: 'No.',
      reason: null, earlierRejectionReason: 'Before.' }) }))],
    ['an earlier rejection beside a reason', () => withPayment(payment({ refund: refund({ earlierRejectionReason: 'Before.' }) }))],
    ['a 501-unit reason', () => withPayment(payment({ refund: refund({ reason: 'n'.repeat(501) }) }))],
    ['a reason with a tab', () => withPayment(payment({ refund: refund({ reason: 'a\tb' }) }))],
    ['an unreadable instant', () => withPayment(payment({ refund: refund({ requestedAt: 'yesterday' }) }))],
    ['a payment without refunded', () => withPayment(without(payment(), 'refunded'))],
    ['bad money in refunded', () => withPayment(payment({ refunded: '200' }))],
    ['refunded above paid', () => withPayment(payment({ paid: '100.00', refunded: '100.01', refund: refunded({ amount: '50.00' }) }))],
    ['refunded while unpaid', () => withPayment(payment({ paid: null, refunded: '200.00', refund: refunded() }))],
    ['a request without refundedOn', () => withPayment(payment({ refund: without(refund(), 'refundedOn') }))],
    ['an impossible refundedOn', () => withPayment(payment({ refunded: '200.00', refund: refunded({ refundedOn: '2026-02-30' }) }))],
    ['a refundedOn in month 13', () => withPayment(payment({ refunded: '200.00', refund: refunded({ refundedOn: '2026-13-01' }) }))],
    ['a refundedOn on day 00', () => withPayment(payment({ refunded: '200.00', refund: refunded({ refundedOn: '2026-12-00' }) }))],
    ['a refunded request without refundedOn', () => withPayment(payment({ refunded: '200.00', refund: refunded({ refundedOn: null }) }))],
    ['refundedOn on an approved request', () => withPayment(payment({ refund: refund({ state: 'APPROVED', amount: '200.00',
      refundedOn: '2026-12-13' }) }))],
    ['a refunded request without an amount', () => withPayment(payment({ refunded: '200.00', refund: refunded({ amount: null }) }))],
    ['a refunded amount above refunded', () => withPayment(payment({ refunded: '100.00', refund: refunded() }))],
    ['a refunded amount of zero', () => withPayment(payment({ refunded: '200.00', refund: refunded({ amount: '0.00' }) }))],
    ['an approved amount above what is left', () => withPayment(payment({ refunded: '900.00',
      refund: refund({ state: 'APPROVED', amount: '200.00' }) }))],
    ['canRequestRefund with nothing left', () => withPayment(payment({ refunded: '1040.00', canRequestRefund: true,
      refund: refunded({ amount: '1040.00' }) }))],
  ])('refuses a detail and a tracked Order with %s', (_, build) => {
    const body = build();
    expect(projectOrderDetail(body)).toBeUndefined();
    expect(projectTrackedOrder(without(body, 'id'))).toBeUndefined();
  });

  it('keeps the key order of the payment and of a request', () => {
    const read = projectOrderDetail(withPayment(payment()));
    expect(Object.keys(read?.payment ?? {})).toEqual(['paid', 'refunded', 'canRequestRefund', 'refund']);
    expect(Object.keys(read?.payment.refund ?? {}))
      .toEqual(['state', 'amount', 'reason', 'decisionReason', 'requestedAt', 'earlierRejectionReason', 'refundedOn']);
  });

  it('reads a refunded request with its date, and offers a new request while some paid cash is left (A4)', () => {
    const done = projectOrderDetail(withPayment(payment({ refunded: '200.00', canRequestRefund: true, refund: refunded() })))?.payment;
    expect(done).toMatchObject({ refunded: '200.00', canRequestRefund: true,
      refund: { state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' } });
    expect(projectOrderDetail(withPayment(payment({ refunded: '200.00', refund: refunded() })))?.payment.canRequestRefund).toBe(false);
    expect(projectOrderDetail(withPayment(payment({ refunded: '200.00', canRequestRefund: true,
      refund: refund({ state: 'REJECTED', decisionReason: 'No.' }) })))?.payment.refunded).toBe('200.00');
    expect(projectTrackedOrder(without(withPayment(payment({ refunded: '200.00', refund: refunded() })), 'id'))?.payment.refund?.refundedOn)
      .toBe('2026-12-13');
  });

  it('posts exactly {"reason"} to the Order, reads the 64 KiB-bounded answer and never retries a refusal', async () => {
    const answer = withPayment(payment());
    const client = session({ [`/api/user/me/orders/${detail.id}/refund-request`]: () => Response.json(answer) });
    await expect(requestRefund(client, detail.id, 'Box arrived damaged')).resolves.toEqual(answer);
    const [request] = client.api.requests;
    expect(request.method).toBe('POST');
    expect(new URL(request.url).pathname).toBe(`/api/user/me/orders/${detail.id}/refund-request`);
    await expect(request.text()).resolves.toBe('{"reason":"Box arrived damaged"}');
    for (const [status, code] of [[409, 'STALE_UPDATE'], [404, 'NOT_FOUND'], [400, 'INVALID_REQUEST'], [403, 'ACCESS_DENIED']] as const) {
      const refused = session({ [`/api/user/me/orders/${detail.id}/refund-request`]: () => apiErrorResponse(status, code) });
      await expect(requestRefund(refused, detail.id, 'x')).rejects.toMatchObject({ code, status });
      expect(refused.api.requests).toHaveLength(1);
    }
  });

  it('refuses an answer for another Order, an unreadable one and one over 64 KiB', async () => {
    const route = (body: () => Response) => session({ [`/api/user/me/orders/${detail.id}/refund-request`]: body });
    const other = route(() => Response.json({ ...withPayment(payment()), id: '00000000-0000-4000-8000-000000000001' }));
    await expect(requestRefund(other, detail.id, 'x')).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    const bad = route(() => Response.json(withPayment(payment({ paid: 'x' }))));
    await expect(requestRefund(bad, detail.id, 'x')).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    const large = route(() => new Response(`${JSON.stringify(fiftyLines(withPayment(payment())))}${' '.repeat(64 * 1024)}`,
      { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await expect(requestRefund(large, detail.id, 'x')).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('accepts a valid answer over 16 KiB (the 64 KiB bound, not the default)', async () => {
    const answer = fiftyLines(withPayment(payment()));
    expect(JSON.stringify(answer).length).toBeGreaterThan(16 * 1024);
    const client = session({ [`/api/user/me/orders/${detail.id}/refund-request`]: () => Response.json(answer) });
    await expect(requestRefund(client, detail.id, 'x')).resolves.toEqual(answer);
  });
});

/** `body` with 50 long lines: a valid answer over the 16 KiB default read bound and under 64 KiB. */
function fiftyLines<T extends object>(body: T): T {
  const line = { name: 'N'.repeat(160), saleUnit: 'S'.repeat(80), quantity: 99, originalQuantity: 99, unitPrice: '27.00', lineTotal: '2673.00' };
  return { ...body, lines: Array.from({ length: 50 }, () => line) };
}

describe('Cancellation REQUESTED option (Ticket 43 U-F4)', () => {
  it.each(['OUT_FOR_DELIVERY', 'FAILED_DELIVERY'])('accepts REQUESTED or SUPPORT on a %s Order, in the detail and in tracking', (status) => {
    for (const cancellation of ['REQUESTED', 'SUPPORT']) {
      expect(projectOrderDetail({ ...detail, status, cancellation })?.cancellation).toBe(cancellation);
      expect(projectTrackedOrder(without({ ...detail, status, cancellation }, 'id'))?.cancellation).toBe(cancellation);
    }
  });

  it.each(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'DELIVERED', 'RETURNED', 'CANCELLED'])('refuses REQUESTED on a %s Order', (status) => {
    expect(projectOrderDetail({ ...detail, status, cancellation: 'REQUESTED' })).toBeUndefined();
    expect(projectTrackedOrder(without({ ...detail, status, cancellation: 'REQUESTED' }, 'id'))).toBeUndefined();
  });

  it('refuses self-service and none after dispatch, and carries no reason or note', () => {
    expect(projectOrderDetail({ ...detail, status: 'OUT_FOR_DELIVERY', cancellation: 'SELF_SERVICE' })).toBeUndefined();
    expect(projectOrderDetail({ ...detail, status: 'OUT_FOR_DELIVERY', cancellation: 'NONE' })).toBeUndefined();
    expect(projectOrderDetail({ ...detail, status: 'OUT_FOR_DELIVERY', cancellation: 'REQUESTED', cancellationReason: 'x' })).toBeUndefined();
    expect(Object.keys(projectOrderDetail({ ...detail, status: 'OUT_FOR_DELIVERY', cancellation: 'REQUESTED' })!)).not.toContain('cancellationRequest');
  });
});
