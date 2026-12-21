import { execFileSync } from 'node:child_process';
import type { APIResponse, Page, Response } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  assigneeOf, assignmentRows, cashPattern, deliveryCopy, deliveryItemKeys, deliveryItemStatuses, deliveryOrdersResponseWhere,
  deliveryPeopleLimit, deliveryUsername, dispatchApi, dispatchCopy, dispatchedRevision, dispatchRoutes,
  expectDeliveryItem, expectDeliveryPage, expectDeliveryPeople, expectDeliveryQuery, forbiddenDeliveryKeys,
  isAssignmentRequest, isDeliveryApiRequest, isDeliveryOrdersRequest, isDeliveryPeopleRequest, isPickupRequest,
  isReadyRequest, pickupResponseWhere, readyResponseWhere, userIdOf,
} from './browser/dispatchSupport';
import { isConfirmRequest } from './browser/staffOrdersSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 40 browser specs trust these helpers to tell a delivery item from a leak, one dispatch command from
// another and the assignee's rows from an earlier one: a key check that let `deliveryPerson` or a review field through,
// a matcher that also took the confirm route, or SQL that read the wrong Order would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const idB = '7a1e2f3c-4d5b-4c6a-8e9f-0a1b2c3d4e5f';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

const item = (overrides: Record<string, unknown> = {}) => ({
  id: idA, trackingNumber: tracking, version: 3, status: 'READY_FOR_DELIVERY', pickupAllowed: true,
  recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4', city: 'Dhaka',
  lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 2 }], cashToCollect: '42.25', previousAttempt: null, cancellationRequested: false, ...overrides,
});
const stored = {
  trackingNumber: tracking, status: 'READY_FOR_DELIVERY', recipientName: 'Rahim Uddin', mobile: '01711111111',
  addressLine: 'House 4', city: 'Dhaka', originalTotal: '42.25',
  lines: [{ lineNumber: 1, name: 'Napa', saleUnit: 'Strip', quantity: 2 }],
} as unknown as StoredOrder;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the dispatch and delivery routes by Order id, status and page', () => {
    expect(dispatchRoutes.deliveryPeople).toBe('/api/staff/delivery-people');
    expect(dispatchRoutes.ready(idA)).toBe(`/api/staff/orders/${idA}/ready`);
    expect(dispatchRoutes.assignment(idA)).toBe(`/api/staff/orders/${idA}/assignment`);
    expect(dispatchRoutes.deliveryList('OUT_FOR_DELIVERY', 2)).toBe('/api/delivery/orders?status=OUT_FOR_DELIVERY&page=2');
    expect(dispatchRoutes.pickup(idA)).toBe(`/api/delivery/orders/${idA}/pickup`);
    expect(dispatchRoutes.deliveryPage).toBe('/delivery');
    expect(deliveryPeopleLimit).toBe(200);
  });

  it('fills the history lines and keeps the plan copy', () => {
    expect(dispatchCopy.readyEntry('8 Dec 2026, 10:42', 'moderator.m', 'aa.dp.1'))
      .toBe('Ready for delivery · 8 Dec 2026, 10:42 · moderator.m (to aa.dp.1)');
    expect(dispatchCopy.changedEntry('aa.dp.2', 't', 'moderator.m')).toBe('Delivery person changed to aa.dp.2 · t · moderator.m');
    expect(dispatchCopy.outEntry('t', 'aa.dp.2')).toBe('Out for delivery · t · aa.dp.2');
    expect(dispatchCopy.changeSubmit).toBe('Change');
    expect(deliveryCopy.dialogBody(tracking)).toBe(`Confirm you have the parcel for ${tracking}.`);
    expect(deliveryCopy.tabs).toEqual({ READY_FOR_DELIVERY: 'Ready to pick up', OUT_FOR_DELIVERY: 'To deliver' });
    expect(deliveryCopy.empty).toEqual({ READY_FOR_DELIVERY: 'Nothing to pick up.', OUT_FOR_DELIVERY: 'Nothing to deliver.' });
    expect(dispatchCopy.wentThrough).toBe('Your change went through.');
    expect(deliveryCopy.products.test('1 product')).toBe(true);
    expect(deliveryCopy.products.test('3 products')).toBe(true);
  });

  it('matches the cash row with or without a space and thousands separators, and refuses a non-money amount', () => {
    expect(cashPattern('1234.50').test('Cash to collect ৳1,234.50')).toBe(true);
    expect(cashPattern('1234.50').test('Cash to collect ৳ 1234.50')).toBe(true);
    expect(cashPattern('1234.50').test('Cash to collect ৳1,234.05')).toBe(false);
    expect(() => cashPattern('12.5')).toThrow('needs a money string');
  });

  it('forbids review, assignee and customer keys but never a delivery item key', () => {
    for (const key of ['review', 'reviews', 'reason', 'deliveryPerson', 'assignments', 'email', 'customerId', 'history']) {
      expect(forbiddenDeliveryKeys).toContain(key);
    }
    expect(deliveryItemKeys.filter((key) => forbiddenDeliveryKeys.includes(key))).toEqual([]);
  });

  it('makes random DeliveryPerson usernames that sort first, newest first, and fit the backend rule', () => {
    const [a, b] = [deliveryUsername(), deliveryUsername()];
    expect(a).toMatch(/^aa\.dp\.[0-9a-z]{8}[0-9a-f]{4}$/);
    expect(a).toMatch(/^(?=.*[a-z])[a-z0-9._-]{3,20}$/);
    expect(a).not.toBe(b);
    expect(a < 'journey.x').toBe(true);
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1_800_000_000_000);
      const earlier = deliveryUsername();
      now.mockReturnValue(1_800_000_000_001);
      expect(deliveryUsername() < earlier, 'a later person is listed before an earlier one').toBe(true);
    } finally {
      now.mockRestore();
    }
  });
});

describe('checks', () => {
  it('expectDeliveryItem accepts the snapshot and refuses an extra key, a leak, a pickup when out, or a changed value', () => {
    expect(expectDeliveryItem(item(), { stored, id: idA, status: 'READY_FOR_DELIVERY', pickupAllowed: true }).id).toBe(idA);
    expect(() => expectDeliveryItem({ ...item(), review: 'PENDING' })).toThrow();
    expect(() => expectDeliveryItem(item({ lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 2, unitPrice: '1.00' }] })))
      .toThrow();
    expect(() => expectDeliveryItem(item({ status: 'OUT_FOR_DELIVERY', pickupAllowed: true }))).toThrow();
    expect(() => expectDeliveryItem(item({ id: idA.toUpperCase() }))).toThrow();
    expect(() => expectDeliveryItem(item({ cashToCollect: '42.2' }))).toThrow();
    expect(() => expectDeliveryItem(item({ lines: [] }))).toThrow();
    expect(() => expectDeliveryItem(item({ city: 'Khulna' }), { stored })).toThrow();
    expect(() => expectDeliveryItem(item({ cashToCollect: '40.00' }), { stored })).toThrow();
    expect(() => expectDeliveryItem(item(), { pickupAllowed: false })).toThrow();
  });

  it('Ticket 39: expectDeliveryItem lists only the current lines and asks for the revised payable', () => {
    const priced = { ...stored, itemsTotal: '50.00', savingTotal: '0.00', deliveryFee: '17.25', originalTotal: '67.25',
      lines: [{ lineNumber: 1, name: 'Napa', saleUnit: 'Strip', quantity: 2, unitPrice: '25.00', unitSaving: '0.00', lineTotal: '50.00' },
        { lineNumber: 2, name: 'Plain', saleUnit: 'Box', quantity: 1, unitPrice: '0.00', unitSaving: '0.00', lineTotal: '0.00' }] } as unknown as StoredOrder;
    const removed = item({ lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 1 }], cashToCollect: '42.25' });
    expect(expectDeliveryItem(removed, { stored: priced, revised: { quantities: [1, 0] } }).cashToCollect).toBe('42.25');
    expect(() => expectDeliveryItem(removed, { stored: priced }), 'the placed lines were expected').toThrow();
    expect(() => expectDeliveryItem(item({ lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 1 },
      { name: 'Plain', saleUnit: 'Box', quantity: 0 }], cashToCollect: '42.25' }), { stored: priced, revised: { quantities: [1, 0] } }),
    'a removed line stays on the card').toThrow();
  });

  it('expectDeliveryItem checks previousAttempt, and takes the Ticket 41 statuses only when told to', () => {
    const attempt = { at: '2026-12-10T08:15:00.000001Z', note: 'Nobody home.' };
    const out = item({ status: 'OUT_FOR_DELIVERY', pickupAllowed: false, previousAttempt: attempt });
    expect(expectDeliveryItem(out, { previousAttempt: { note: 'Nobody home.' } }).previousAttempt).toEqual(attempt);
    expect(expectDeliveryItem(item({ status: 'OUT_FOR_DELIVERY', pickupAllowed: false }), { previousAttempt: null })
      .previousAttempt).toBeNull();
    expect(() => expectDeliveryItem(out, { previousAttempt: null })).toThrow();
    expect(() => expectDeliveryItem(out, { previousAttempt: { note: 'Other.' } })).toThrow();
    const without: Record<string, unknown> = { ...item() };
    delete without.previousAttempt;
    expect(() => expectDeliveryItem(without), 'previousAttempt is required').toThrow();
    for (const bad of [{ ...attempt, extra: 1 }, { at: attempt.at }, { ...attempt, at: '2026-12-10T08:15:00+06:00' },
      { ...attempt, note: ' ' }, { ...attempt, note: 'a'.repeat(501) }]) {
      expect(() => expectDeliveryItem(item({ previousAttempt: bad })), JSON.stringify(bad).slice(0, 20)).toThrow();
    }
    for (const status of ['DELIVERED', 'FAILED_DELIVERY'] as const) {
      const answer = item({ status, pickupAllowed: false });
      expect(() => expectDeliveryItem(answer), `${status} is not a list status`).toThrow();
      expect(expectDeliveryItem(answer, {}, deliveryItemStatuses).status).toBe(status);
      expect(() => expectDeliveryItem(item({ status, pickupAllowed: true }), {}, deliveryItemStatuses)).toThrow();
    }
  });

  it('expectDeliveryPage checks size, the count of this page, the status and no repeated Order', () => {
    const page = { items: [item(), item({ id: idB })], page: 0, size: 20, totalItems: 2 };
    expect(expectDeliveryPage(page, { status: 'READY_FOR_DELIVERY', page: 0 }).items).toHaveLength(2);
    expect(() => expectDeliveryPage(page, { status: 'OUT_FOR_DELIVERY', page: 0 })).toThrow();
    expect(() => expectDeliveryPage({ ...page, totalItems: 3 }, { status: 'READY_FOR_DELIVERY', page: 0 })).toThrow();
    expect(() => expectDeliveryPage({ ...page, items: [item(), item()] }, { status: 'READY_FOR_DELIVERY', page: 0 }))
      .toThrow();
    expect(() => expectDeliveryPage({ ...page, size: 10 }, { status: 'READY_FOR_DELIVERY', page: 0 })).toThrow();
    expect(expectDeliveryPage({ items: [], page: 1, size: 20, totalItems: 20 },
      { status: 'READY_FOR_DELIVERY', page: 1 }).items).toEqual([]);
  });

  it('expectDeliveryPeople needs exactly {id, username}, ascending usernames and every person under the cap', () => {
    const people = { items: [{ id: idA, username: 'aa.dp.1' }, { id: idB, username: 'aa.dp.2' }], totalItems: 2 };
    expect(expectDeliveryPeople(people).items).toHaveLength(2);
    expect(() => expectDeliveryPeople({ ...people, items: [...people.items].reverse() })).toThrow();
    expect(() => expectDeliveryPeople({ ...people, totalItems: 3 })).toThrow();
    expect(() => expectDeliveryPeople({ ...people, items: [{ ...people.items[0], role: 'DELIVERY_PERSON' }],
      totalItems: 1 })).toThrow();
  });

  it('expectDeliveryQuery takes a status and an optional page, each once', () => {
    expect(expectDeliveryQuery('?status=READY_FOR_DELIVERY')).toEqual({ status: 'READY_FOR_DELIVERY', page: 0 });
    expect(expectDeliveryQuery('?status=OUT_FOR_DELIVERY&page=2')).toEqual({ status: 'OUT_FOR_DELIVERY', page: 2 });
    expect(() => expectDeliveryQuery('?status=PLACED')).toThrow();
    expect(() => expectDeliveryQuery('?status=READY_FOR_DELIVERY&status=OUT_FOR_DELIVERY')).toThrow();
    expect(() => expectDeliveryQuery('?status=READY_FOR_DELIVERY&q=x')).toThrow();
    expect(() => expectDeliveryQuery('?page=0')).toThrow();
  });
});

describe('API client', () => {
  it('sends ready and assignment as {version, deliveryPersonId}, pickup as {version}, and reads the lists', async () => {
    const call = vi.fn(async () => ({}) as APIResponse);
    const api = dispatchApi({ call } as unknown as ApiSession);
    await api.deliveryPeople();
    await api.ready(idA, 2, idB);
    await api.assignment(idA, 3, idB);
    await api.deliveryOrders('OUT_FOR_DELIVERY', 1);
    await api.pickup(idA, 4);
    await api.raw('POST', dispatchRoutes.pickup(idA), 'version=4', { 'Content-Type': 'text/plain' }, null);
    const json = { 'Content-Type': 'application/json' };
    expect(call.mock.calls).toEqual([
      ['GET', '/api/staff/delivery-people'],
      ['POST', `/api/staff/orders/${idA}/ready`, { data: `{"version":2,"deliveryPersonId":"${idB}"}`, headers: json }],
      ['POST', `/api/staff/orders/${idA}/assignment`, { data: `{"version":3,"deliveryPersonId":"${idB}"}`, headers: json }],
      ['GET', '/api/delivery/orders?status=OUT_FOR_DELIVERY&page=1'],
      ['POST', `/api/delivery/orders/${idA}/pickup`, { data: '{"version":4}', headers: json }],
      ['POST', `/api/delivery/orders/${idA}/pickup`, { data: 'version=4', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });
});

describe('SQL readers', () => {
  it('reads the assignment rows by username, oldest first, with a deleted person as null', () => {
    const rows = [{ deliveryPerson: null, actor: 'moderator.m', occurredAt: 'x', orderVersion: 2, hasRequestId: true },
      { deliveryPerson: 'aa.dp.2', actor: 'moderator.m', occurredAt: 'y', orderVersion: 3, hasRequestId: true }];
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify(rows));
    expect(assignmentRows(tracking)).toEqual(rows);
    expect(sqlOf()).toContain(`${schema}.order_assignments a LEFT JOIN ${schema}.users d ON d.id = a.delivery_person_user_id`);
    expect(sqlOf()).toContain('ORDER BY a.occurred_at, a.order_version');
    expect(sqlOf()).toContain(`tracking_number = '${tracking}'`);
  });

  it('reads the dispatched revision (null before pickup), the assignee and a User id', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('null').mockReturnValueOnce('2').mockReturnValueOnce('')
      .mockReturnValueOnce('aa.dp.1').mockReturnValueOnce(idA.toUpperCase()).mockReturnValueOnce('');
    expect(dispatchedRevision(tracking)).toBeNull();
    expect(dispatchedRevision(tracking)).toBe(2);
    expect(assigneeOf(tracking)).toBeNull();
    expect(assigneeOf(tracking)).toBe('aa.dp.1');
    expect(userIdOf('aa.dp.1')).toBe(idA);
    expect(() => userIdOf('aa.dp.1')).toThrow('userIdOf found no User');
    expect(sqlOf(0)).toContain('dispatched_contents_revision');
    expect(sqlOf(2)).toContain('delivery_person_user_id');
  });

  it('checks the Tracking Number, the username and the schema before building SQL', () => {
    expect(() => assignmentRows("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow();
    expect(() => dispatchedRevision('mw-7k3q-92xd')).toThrow();
    expect(() => userIdOf("x'; --")).toThrow();
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => assigneeOf(tracking)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('request matchers and waiters', () => {
  const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

  it('tells ready, assignment, pickup, the delivery list and delivery people apart on the API origin', () => {
    expect(isReadyRequest(at(`/api/staff/orders/${idA}/ready`), 'POST')).toBe(true);
    expect(isReadyRequest(at(`/api/staff/orders/${idA}/ready`), 'GET')).toBe(false);
    expect(isReadyRequest(at(`/api/staff/orders/${idA}/confirm`), 'POST')).toBe(false);
    expect(isReadyRequest(at(`/api/staff/orders/${idA}/ready`, 'http://example.test'), 'POST')).toBe(false);
    expect(isAssignmentRequest(at(`/api/staff/orders/${idA}/assignment`), 'POST')).toBe(true);
    expect(isAssignmentRequest(at(`/api/staff/orders/${idA}/ready`), 'POST')).toBe(false);
    expect(isPickupRequest(at(`/api/delivery/orders/${idA}/pickup`), 'POST')).toBe(true);
    expect(isPickupRequest(at('/api/delivery/orders?status=READY_FOR_DELIVERY'), 'GET')).toBe(false);
    expect(isDeliveryOrdersRequest(at('/api/delivery/orders?status=READY_FOR_DELIVERY&page=0'), 'GET')).toBe(true);
    expect(isDeliveryOrdersRequest(at(`/api/delivery/orders/${idA}/pickup`), 'POST')).toBe(false);
    expect(isDeliveryPeopleRequest(at('/api/staff/delivery-people'), 'GET')).toBe(true);
    expect(isDeliveryApiRequest(at(`/api/delivery/orders/${idA}/pickup`), 'POST')).toBe(true);
    expect(isDeliveryApiRequest(at('/api/staff/delivery-people'), 'GET')).toBe(false);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}/ready`), 'POST')).toBe(false);
  });

  it('waits for the next answered dispatch response, skipping a 401', () => {
    const predicates: ((response: Response) => boolean)[] = [];
    const fakePage = {
      waitForResponse: (predicate: (response: Response) => boolean) => { predicates.push(predicate); return Promise.resolve(); },
    } as unknown as Page;
    void readyResponseWhere(fakePage);
    void pickupResponseWhere(fakePage);
    void deliveryOrdersResponseWhere(fakePage);
    const answer = (status: number, requestPath: string, method = 'POST') => ({
      status: () => status, url: () => `${apiUrl}${requestPath}`, request: () => ({ method: () => method }),
    }) as unknown as Response;
    const [ready, pickup, list] = predicates;
    expect(ready(answer(409, `/api/staff/orders/${idA}/ready`))).toBe(true);
    expect(ready(answer(401, `/api/staff/orders/${idA}/ready`))).toBe(false);
    expect(ready(answer(200, `/api/staff/orders/${idA}/assignment`))).toBe(false);
    expect(pickup(answer(404, `/api/delivery/orders/${idA}/pickup`))).toBe(true);
    expect(list(answer(200, '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0', 'GET'))).toBe(true);
    expect(list(answer(200, `/api/delivery/orders/${idA}/pickup`))).toBe(false);
  });
});

describe('Ticket 43: the delivery item flag', () => {
  it('requires a boolean cancellationRequested right after previousAttempt and lets only an Out item raise it', () => {
    expect(deliveryItemKeys).toContain('cancellationRequested');
    expect(() => expectDeliveryItem(item({ status: 'OUT_FOR_DELIVERY', pickupAllowed: false, cancellationRequested: true }),
      { cancellationRequested: true })).not.toThrow();
    const rest: Record<string, unknown> = item();
    delete rest.cancellationRequested;
    const misplaced = { cancellationRequested: false, ...Object.fromEntries(Object.entries(item()).filter(([key]) => key !== 'cancellationRequested')) };
    const cases: [string, unknown][] = [
      ['a missing flag', rest],
      ['a string flag', item({ cancellationRequested: 'true' })],
      ['a flag on a Ready item', item({ cancellationRequested: true })],
      ['the flag out of position', misplaced],
    ];
    for (const [what, body] of cases) expect(() => expectDeliveryItem(body), what).toThrow();
    expect(() => expectDeliveryItem(item(), { cancellationRequested: true }), 'a flag expected but absent').toThrow();
  });
});
