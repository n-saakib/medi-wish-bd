import { execFileSync } from 'node:child_process';
import type { APIRequestContext, APIResponse, Page, Response } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  customerOrderStatuses, customerStatusText, detailDeliveryKeys, detailLineKeys, detailResponseWhere, detailSummaryKeys, expectHistoryPage,
  expectOrderDetail, expectSameNotFound, forbiddenOrderKeys, historyApi, historyItemKeys, historyPageKeys, historyPageSize,
  cancellationOptionsFor, historyResponseWhere, holdsAny, isDetailRequest, isHistoryRequest, orderDetailKeys, orderHistoryCopy,
  orderHistoryRoutes, orderSnapshot, rawAccountPlacement, revisedFigures,
} from './browser/orderHistorySupport';
import type { ProfileApi } from './browser/profileSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 33 browser specs trust these helpers to tell an own, ordered, snapshot-true history from a leak: a page
// check that compared `placedAt` strings, a key scan that missed a nested internal field or a matcher that also took
// the detail route would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '9f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
const idB = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
const item = (overrides: Record<string, unknown> = {}) => ({
  id: idA, trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', placedAt: '2026-12-06T09:15:30Z', total: '206.25',
  ...overrides,
});
const page = (items: unknown[], overrides: Record<string, unknown> = {}) => ({
  items, page: 0, size: 20, totalItems: items.length, ...overrides,
});

const stored: StoredOrder = {
  trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', customerUsername: 'synthetic.user',
  guestBindingHash: null, hasVerifier: false, argon2idVerifier: false, placementId: idB, hasFingerprint: true,
  recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'Synthetic House 1, Road 12', city: 'Dhaka',
  itemsTotal: '189.00', savingTotal: '6.00', deliveryFee: '17.25', originalTotal: '206.25', pricedOn: '2026-12-06',
  lines: [{
    lineNumber: 1, itemType: 'PRODUCT', itemId: idB, name: 'Cetrizol', genericName: null, saleUnit: 'Strip of 10',
    requireValidation: false, quantity: 2, sellingPrice: '30.00', mrp: '45.00', unitPrice: '27.00', unitSaving: '3.00',
    discountId: null, discountTargetType: null, discountKind: null, discountValue: null, lineTotal: '54.00',
  }],
  outbox: 1,
};
/** The Ticket 38 option a status admits under the default cutoff (§5), so a fixture of any status stays valid. */
const defaultOption = (status: unknown) => ({ PLACED: 'SELF_SERVICE', CONFIRMED: 'SELF_SERVICE', READY_FOR_DELIVERY: 'SUPPORT',
  OUT_FOR_DELIVERY: 'SUPPORT', FAILED_DELIVERY: 'SUPPORT' } as Record<string, string>)[String(status)] ?? 'NONE';
const detail = (overrides: Record<string, unknown> = {}) => ({
  id: idA, trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', cancellation: defaultOption(overrides.status ?? 'PLACED'),
  paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123Z',
  lines: [{ name: 'Cetrizol', saleUnit: 'Strip of 10', quantity: 2, originalQuantity: 2, unitPrice: '27.00', lineTotal: '54.00' }],
  summary: { items: '189.00', saving: '6.00', deliveryFee: '17.25', total: '206.25', originalTotal: '206.25' },
  delivery: { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'Synthetic House 1, Road 12', city: 'Dhaka' },
  payment: { paid: null, refunded: '0.00', canRequestRefund: false, refund: null },
  ...overrides,
});
const placed = { id: idA, placedAt: '2026-12-06T09:15:30.123Z' };

function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}): APIResponse {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status: () => status, text: async () => text, json: async () => JSON.parse(text) as unknown,
    headers: () => ({ 'cache-control': 'no-store', 'x-request-id': 'request-1', ...headers }),
  } as unknown as APIResponse;
}

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('keeps the key lists sorted and the forbidden keys out of every projection', () => {
    for (const keys of [historyPageKeys, historyItemKeys, orderDetailKeys, detailLineKeys, detailSummaryKeys,
      detailDeliveryKeys]) {
      expect(keys).toEqual([...keys].sort());
      expect(keys.filter((key) => forbiddenOrderKeys.includes(key))).toEqual([]);
    }
    expect(historyPageSize).toBe(20);
  });

  it('names the API routes and pages by Order id', () => {
    expect(orderHistoryRoutes.list).toBe('/api/user/me/orders');
    expect(orderHistoryRoutes.detail(idA)).toBe(`/api/user/me/orders/${idA}`);
    expect(orderHistoryRoutes.listPage).toBe('/account/orders');
    expect(orderHistoryRoutes.detailPage(idA)).toBe(`/account/orders/${idA}`);
  });

  it('fills the copy templates of plan §7.5', () => {
    expect(orderHistoryCopy.pageStatus(2, 3)).toBe('Page 2 of 3');
    expect(orderHistoryCopy.placedLine('6 Dec 2026, 3:15 pm')).toBe('6 Dec 2026, 3:15 pm · Cash on Delivery');
    expect(orderHistoryCopy.lineMeta('Strip of 10', 2, '৳27.00')).toBe('Strip of 10 · 2 × ৳27.00');
    expect(orderHistoryCopy.notFound).toBe('We couldn\'t find this order.');
  });
});

describe('expectHistoryPage', () => {
  it('accepts an exact page and orders instants by time, not by string', () => {
    // '…30.123Z' sorts before '…30Z' as a string but is the later instant, so it comes first.
    const body = page([item({ placedAt: '2026-12-06T09:15:30.123Z' }), item({ id: idB, placedAt: '2026-12-06T09:15:30Z' })]);
    expect(expectHistoryPage(body, { page: 0 })).toBe(body);
    expect(() => expectHistoryPage(page([item({ placedAt: '2026-12-06T09:15:30Z' }),
      item({ id: idB, placedAt: '2026-12-06T09:15:30.123Z' })]), { page: 0 })).toThrow();
  });

  it('breaks ties on equal placedAt strings by descending id only', () => {
    expect(() => expectHistoryPage(page([item({ id: idA }), item({ id: idB })]), { page: 0 })).not.toThrow();
    expect(() => expectHistoryPage(page([item({ id: idB }), item({ id: idA })]), { page: 0 })).toThrow();
  });

  it('refuses a wrong page, size, extra key, bad item and a nested forbidden key', () => {
    expect(() => expectHistoryPage(page([item()]), { page: 1 })).toThrow();
    expect(() => expectHistoryPage(page([item()], { size: 50 }), { page: 0 })).toThrow();
    expect(() => expectHistoryPage({ ...page([item()]), next: 1 }, { page: 0 })).toThrow();
    expect(() => expectHistoryPage(page(Array.from({ length: 21 }, () => item())), { page: 0 })).toThrow();
    for (const bad of [{ id: idA.toUpperCase() }, { trackingNumber: 'MW-7K3Q-92XI' }, { status: 'SHIPPED' },
      { total: '206.2' }, { placedAt: 'yesterday' }]) {
      expect(() => expectHistoryPage(page([item(bad)]), { page: 0 }), JSON.stringify(bad)).toThrow();
    }
    expect(() => expectHistoryPage(page([{ ...item(), actions: [] }]), { page: 0 })).toThrow();
  });
});

describe('Ticket 34: Confirmed Orders in the Customer projection', () => {
  it('accepts CONFIRMED in a history item, keeps the order checks and still refuses other statuses', () => {
    const body = page([item({ status: 'CONFIRMED' }), item({ id: idB, placedAt: '2026-12-06T09:15:29Z' })]);
    expect(expectHistoryPage(body, { page: 0 }).items[0].status).toBe('CONFIRMED');
    for (const status of ['SHIPPED', 'confirmed', 'cancelled', 'delivered', 'FAILED', null]) {
      expect(() => expectHistoryPage(page([item({ status })]), { page: 0 }), String(status)).toThrow();
    }
    expect(orderHistoryCopy.statusConfirmed).toBe('Confirmed');
  });

  it('accepts a CONFIRMED detail only when the database holds CONFIRMED', () => {
    expect(expectOrderDetail(detail({ status: 'CONFIRMED' }), { ...stored, status: 'CONFIRMED' }, placed).status)
      .toBe('CONFIRMED');
    expect(() => expectOrderDetail(detail({ status: 'CONFIRMED' }), stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail(), { ...stored, status: 'CONFIRMED' }, placed)).toThrow();
  });
});

describe('Ticket 37: Cancelled Orders in the Customer projection', () => {
  it('accepts CANCELLED in a history item and a detail only when the database holds CANCELLED', () => {
    expect(expectHistoryPage(page([item({ status: 'CANCELLED' })]), { page: 0 }).items[0].status).toBe('CANCELLED');
    const cancelled = { ...stored, status: 'CANCELLED' };
    expect(expectOrderDetail(detail({ status: 'CANCELLED' }), cancelled, placed).status).toBe('CANCELLED');
    expect(() => expectOrderDetail(detail({ status: 'CANCELLED' }), stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail(), cancelled, placed)).toThrow();
  });

  it('keeps the review, reviews, reason and reviewer out of the Customer keys and names the chip "Cancelled"', () => {
    for (const keys of [historyItemKeys, orderDetailKeys]) {
      expect(keys.filter((key) => ['review', 'reviews', 'reason', 'actor', 'history'].includes(key))).toEqual([]);
    }
    expect(() => expectOrderDetail({ ...detail({ status: 'CANCELLED' }), reason: 'x' }, { ...stored, status: 'CANCELLED' },
      placed)).toThrow();
    expect(orderHistoryCopy.statusCancelled).toBe('Cancelled');
  });
});

describe('Ticket 41: delivery outcomes in the Customer projection', () => {
  it('accepts the three outcome statuses in a history item and a detail only when the database holds them', () => {
    expect(customerOrderStatuses).toEqual(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY',
      'DELIVERED', 'RETURNED', 'CANCELLED']);
    for (const status of ['FAILED_DELIVERY', 'DELIVERED', 'RETURNED']) {
      expect(expectHistoryPage(page([item({ status })]), { page: 0 }).items[0].status).toBe(status);
      expect(expectOrderDetail(detail({ status }), { ...stored, status }, placed).status).toBe(status);
      expect(() => expectOrderDetail(detail({ status }), stored, placed), status).toThrow();
      expect(() => expectOrderDetail(detail(), { ...stored, status }, placed), status).toThrow();
    }
  });

  it('names every chip and keeps the note, the assignee and the actor out of the Customer keys', () => {
    expect(customerOrderStatuses.map(customerStatusText)).toEqual(['Placed', 'Confirmed', 'Ready for delivery',
      'Out for delivery', 'Delivery attempt failed', 'Delivered', 'Returned', 'Cancelled']);
    for (const keys of [historyItemKeys, orderDetailKeys]) {
      expect(keys.filter((key) => ['note', 'previousAttempt', 'deliveryPerson', 'assignments'].includes(key))).toEqual([]);
    }
    expect(() => expectOrderDetail({ ...detail({ status: 'FAILED_DELIVERY' }), note: 'x' },
      { ...stored, status: 'FAILED_DELIVERY' }, placed)).toThrow();
  });
});

describe('expectOrderDetail', () => {
  it('accepts the stored snapshot with the id and placedAt of the list or placement answer', () => {
    expect(expectOrderDetail(detail(), stored, placed).summary.total).toBe('206.25');
  });

  it('refuses any drift from the snapshot, an extra key or an internal field', () => {
    expect(() => expectOrderDetail(detail({ id: idB }), stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail({ placedAt: '2026-12-06T09:15:30Z' }), stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail({ lines: [{ ...detail().lines[0], name: 'Renamed' }] }), stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail({ summary: { ...detail().summary, saving: '0.00' } }), stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail({ delivery: { ...detail().delivery, city: 'Khulna' } }), stored, placed)).toThrow();
    expect(() => expectOrderDetail({ ...detail(), actions: [] }, stored, placed)).toThrow();
    expect(() => expectOrderDetail(detail({ lines: [{ ...detail().lines[0], mrp: '45.00' }] }), stored, placed)).toThrow();
  });

  it('Ticket 39: accepts the revised line and summary against the accepted snapshot, and refuses the old figures', () => {
    // One line of 2 at 27.00 (saving 3.00) lowered to 1: line 27.00, items 27.00, saving 3.00, total 44.25.
    const revised = detail({
      lines: [{ ...detail().lines[0], quantity: 1, lineTotal: '27.00' }],
      summary: { items: '27.00', saving: '3.00', deliveryFee: '17.25', total: '44.25', originalTotal: '206.25' },
    });
    expect(expectOrderDetail(revised, stored, { ...placed, quantities: [1] }).summary.total).toBe('44.25');
    expect(() => expectOrderDetail(revised, stored, placed), 'no revision was expected').toThrow();
    expect(() => expectOrderDetail(detail(), stored, { ...placed, quantities: [1] }), 'a revision was expected').toThrow();
    expect(() => expectOrderDetail(detail({ lines: [{ ...detail().lines[0], originalQuantity: 1 }] }), stored, placed)).toThrow();
  });

  it('Ticket 39: revisedFigures keeps the placed figures and takes a removed line to 0.00', () => {
    expect(revisedFigures(stored, [2]).total).toBe('206.25');
    expect(revisedFigures(stored, [0])).toMatchObject({ lineTotals: ['0.00'], items: '0.00', saving: '0.00', total: '17.25' });
  });
});

describe('expectSameNotFound', () => {
  const notFound = (requestId: string) => fakeResponse(404,
    { code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId }, { 'x-request-id': requestId });

  it('accepts equal 404 envelopes apart from requestId', async () => {
    await expect(expectSameNotFound([notFound('r1'), notFound('r2')], ['MW-7K3Q-92XD'])).resolves.toBeUndefined();
  });

  it('refuses a different body, a 200 or a private value in the text', async () => {
    const other = fakeResponse(404, { code: 'NOT_FOUND', message: 'Order missing.', requestId: 'r3' }, { 'x-request-id': 'r3' });
    await expect(expectSameNotFound([notFound('r1'), other], [])).rejects.toThrow();
    await expect(expectSameNotFound([notFound('r1'), fakeResponse(200, detail())], [])).rejects.toThrow();
    await expect(expectSameNotFound([notFound('MW-7K3Q-92XD')], ['MW-7K3Q-92XD'])).rejects.toThrow();
  });
});

describe('database and API helpers', () => {
  it('drops the outbox count from the stored Orders', () => {
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify([stored]));
    const [snapshot] = orderSnapshot(['MW-7K3Q-92XD']);
    expect(snapshot).not.toHaveProperty('outbox');
    expect(snapshot.trackingNumber).toBe('MW-7K3Q-92XD');
    expect((vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input)
      .toContain("o.tracking_number IN ('MW-7K3Q-92XD')");
  });

  it('reads the history routes with the given client\'s headers, overridable per call', async () => {
    const get = vi.fn(async () => fakeResponse(200, page([])));
    const auth = {
      api: { get }, headers: async (extra: Record<string, string> = {}) => ({ Authorization: 'Bearer t', ...extra }),
    } as unknown as ProfileApi;
    const history = historyApi(auth);
    await history.list();
    await history.list('?page=1');
    await history.detail(idA);
    await history.raw(orderHistoryRoutes.list, { Authorization: 'Bearer bad' });
    expect(get.mock.calls).toEqual([
      [`${apiUrl}/api/user/me/orders`, { headers: { Authorization: 'Bearer t' } }],
      [`${apiUrl}/api/user/me/orders?page=1`, { headers: { Authorization: 'Bearer t' } }],
      [`${apiUrl}/api/user/me/orders/${idA}`, { headers: { Authorization: 'Bearer t' } }],
      [`${apiUrl}/api/user/me/orders`, { headers: { Authorization: 'Bearer bad' } }],
    ]);
  });

  it('posts one raw account placement with the expected total and no status check', async () => {
    const post = vi.fn(async () => fakeResponse(409, { code: 'ACCOUNT_CLOSING' }));
    const auth = { headers: async (extra: Record<string, string> = {}) => ({ Authorization: 'Bearer t', ...extra }) } as
      unknown as ProfileApi;
    const address = { recipientName: 'Synthetic Name', mobile: '01712345678', addressLine: 'House 1', city: 'Dhaka' };
    const response = await rawAccountPlacement({ post } as unknown as APIRequestContext, auth,
      [{ productId: idB, quantity: 1 }], address, '36.25');
    expect(response.status()).toBe(409);
    const [url, options] = post.mock.calls[0] as unknown as [string, { headers: Record<string, string>; data: string }];
    expect(url).toBe(`${apiUrl}/api/user/me/orders`);
    expect(options.headers).toEqual({ Authorization: 'Bearer t', 'Content-Type': 'application/json' });
    const body = JSON.parse(options.data) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['address', 'expectedTotal', 'lines', 'paymentMethod', 'placementId']);
    expect(body).toMatchObject({ paymentMethod: 'COD', expectedTotal: '36.25', address });
  });
});

describe('request matchers and waiters', () => {
  const at = (path: string, origin = apiUrl) => new URL(`${origin}${path}`);

  it('tells the list from the detail route on the API origin, GET only', () => {
    expect(isHistoryRequest(at('/api/user/me/orders'), 'GET')).toBe(true);
    expect(isHistoryRequest(at('/api/user/me/orders?page=1'), 'GET')).toBe(true);
    expect(isHistoryRequest(at(`/api/user/me/orders/${idA}`), 'GET')).toBe(false);
    expect(isHistoryRequest(at('/api/user/me/orders'), 'POST')).toBe(false);
    expect(isHistoryRequest(at('/api/user/me/orders', 'http://example.test'), 'GET')).toBe(false);
    expect(isDetailRequest(at(`/api/user/me/orders/${idA}`), 'GET')).toBe(true);
    expect(isDetailRequest(at('/api/user/me/orders/not-a-uuid'), 'GET')).toBe(true);
    expect(isDetailRequest(at('/api/user/me/orders'), 'GET')).toBe(false);
    expect(isDetailRequest(at(`/api/user/me/orders/${idA}/lines`), 'GET')).toBe(false);
  });

  it('waits for the next answered list or detail response, skipping a 401', () => {
    const predicates: ((response: Response) => boolean)[] = [];
    const fakePage = {
      waitForResponse: (predicate: (response: Response) => boolean) => { predicates.push(predicate); return Promise.resolve(); },
    } as unknown as Page;
    void historyResponseWhere(fakePage);
    void detailResponseWhere(fakePage);
    const answer = (status: number, path: string, method = 'GET') => ({
      status: () => status, url: () => `${apiUrl}${path}`, request: () => ({ method: () => method }),
    }) as unknown as Response;
    const [list, one] = predicates;
    expect(list(answer(200, '/api/user/me/orders?page=0'))).toBe(true);
    expect(list(answer(401, '/api/user/me/orders'))).toBe(false);
    expect(list(answer(200, `/api/user/me/orders/${idA}`))).toBe(false);
    expect(one(answer(404, `/api/user/me/orders/${idA}`))).toBe(true);
    expect(one(answer(401, `/api/user/me/orders/${idA}`))).toBe(false);
  });

  it('finds any of the values in a text', () => {
    expect(holdsAny('/account/orders/x', ['x', 'y'])).toBe(true);
    expect(holdsAny('/account/orders', ['MW-7K3Q-92XD'])).toBe(false);
    expect(holdsAny('anything', [])).toBe(false);
  });
});

describe('Ticket 38: cancellation in the Customer projection', () => {
  it('adds cancellation, not version, to the detail keys', () => {
    expect(orderDetailKeys).toContain('cancellation');
    expect(orderDetailKeys).not.toContain('version');
  });

  it('admits only the options of the status under some cutoff and the exact option when asked', () => {
    expect(customerOrderStatuses.map((status) => cancellationOptionsFor(status))).toEqual([['SELF_SERVICE'],
      ['SELF_SERVICE', 'SUPPORT'], ['SELF_SERVICE', 'SUPPORT'], ['SUPPORT', 'REQUESTED'], ['SUPPORT', 'REQUESTED'], ['NONE'],
      ['NONE'], ['NONE']]);
    expect(expectOrderDetail(detail(), stored, { ...placed, cancellation: 'SELF_SERVICE' }).cancellation).toBe('SELF_SERVICE');
    const confirmed = { ...stored, status: 'CONFIRMED' };
    expect(expectOrderDetail(detail({ status: 'CONFIRMED', cancellation: 'SUPPORT' }), confirmed, placed).cancellation)
      .toBe('SUPPORT');
    const cases: [string, unknown, StoredOrder][] = [
      ['support on a Placed Order', detail({ cancellation: 'SUPPORT' }), stored],
      ['none on a Placed Order', detail({ cancellation: 'NONE' }), stored],
      ['self-service on a Cancelled Order', detail({ status: 'CANCELLED', cancellation: 'SELF_SERVICE' }),
        { ...stored, status: 'CANCELLED' }],
      ['self-service on an Out Order', detail({ status: 'OUT_FOR_DELIVERY', cancellation: 'SELF_SERVICE' }),
        { ...stored, status: 'OUT_FOR_DELIVERY' }],
      ['an unknown option', detail({ cancellation: 'ALLOWED' }), stored],
      ['a missing cancellation', (() => { const rest: Record<string, unknown> = detail(); delete rest.cancellation; return rest; })(), stored],
      ['a version key', detail({ version: 1 }), stored],
    ];
    for (const [what, body, order] of cases) {
      expect(() => expectOrderDetail(body, order, placed), what).toThrow();
    }
    expect(() => expectOrderDetail(detail(), stored, { ...placed, cancellation: 'SUPPORT' }), 'another exact option').toThrow();
  });
});
