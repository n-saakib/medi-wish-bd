import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  approveStaffOrder, arrangeRetry, cancelStaffOrder, changeDeliveryPerson, confirmStaffOrder, loadDeliveryPeople, recordFailedAttempt,
  recordReturn, markReadyForDelivery, addCoordinationNote, recordCancellationRequest,
  projectDeliveryPeople, statusChipClass, loadStaffOrderDetail, loadStaffOrderPage, projectGuestPasswordResult,
  projectStaffOrderDetail, projectStaffOrderPage, regenerateGuestPassword, rejectStaffOrder,
  collectionAmountMinor, collectionNoteProblem, minorMoney, moneyMinor, recordCollection, recordRefund, referenceProblem,
  refundAmountProblem, refundRecordProblem, reviewRefund, voidCollection, maxRevisions, reviseStaffOrder,
  staffOrderFilterParam, staffOrderTimeline, type GuestPasswordCommand, type StaffOrderDetail, type StaffOrderFilter,
} from '../src/lib/staffOrders';
import { apiErrorResponse, apiRoutes, staffOrderBody, staffOrderItem } from './fakeApi';
import requestContract from './fixtures/cancellationRequestContract.json';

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
  history: [...detail.history, { status: 'CONFIRMED', at: '2026-12-06T10:00:00Z', actor: 'owner.admin', note: null, byCustomer: false }] };
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, page: 0, size: 20, totalItems: items.length, ...extra });
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const detailPath = `/api/staff/orders/${detail.id}`;

describe('Staff Order requests (U-F1)', () => {
  it.each([
    ['PLACED', 0, '/api/staff/orders?status=PLACED&page=0'],
    ['CONFIRMED', 2, '/api/staff/orders?status=CONFIRMED&page=2'],
    ['READY_FOR_DELIVERY', 0, '/api/staff/orders?status=READY_FOR_DELIVERY&page=0'],
    ['MESSAGES', 0, '/api/staff/orders?messages=FAILED&page=0'],
    ['MESSAGES', 3, '/api/staff/orders?messages=FAILED&page=3'],
    ['ALL', 1, '/api/staff/orders?page=1'],
  ] as const)('reads the %s tab page %i with only its status and page', async (filter, number, url) => {
    const client = session({ '/api/staff/orders': () => Response.json(page([], { page: number, totalItems: 0 })) });
    await loadStaffOrderPage(client, filter, number);
    expect(client.urls()).toEqual([url]);
    expect(client.api.requests[0].method).toBe('GET');
  });

  it('accepts a Failed messages page of Orders in any status, since the list item carries no message state', async () => {
    const items = [item, { ...item, id: staffOrderItem(staffOrderBody(2)).id, status: 'CONFIRMED' },
      { ...item, id: staffOrderItem(staffOrderBody(3)).id, status: 'OUT_FOR_DELIVERY' }];
    const client = session({ '/api/staff/orders': () => Response.json(page(items)) });
    await expect(loadStaffOrderPage(client, 'MESSAGES', 0)).resolves.toMatchObject({ totalItems: 3 });
  });

  it('keeps only the contract keys of a queue item', async () => {
    const client = session({ '/api/staff/orders': () => Response.json(page([item])) });
    await expect(loadStaffOrderPage(client, 'PLACED', 0)).resolves.toEqual({ items: [item], page: 0, size: 20, totalItems: 1 });
  });

  it.each([
    ['another page number', 'ALL', page([item], { page: 1 })],
    ['fewer items than its count', 'ALL', page([item], { totalItems: 2 })],
    ['a Confirmed Order on the Placed tab', 'PLACED', page([{ ...item, status: 'CONFIRMED' }])],
    ['fewer items than its count on the Failed messages tab', 'MESSAGES', page([item], { totalItems: 2 })],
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

  it('accepts a 50-line detail of maximum-length 3-byte names over 64 KiB and refuses one over 512 KiB', async () => {
    const line = { ...detail.lines[0], name: 'অ'.repeat(160), genericName: 'গ'.repeat(200), saleUnit: 'স'.repeat(80) };
    const large = { ...detail, lines: Array.from({ length: 50 }, (_, index) => ({ ...line, line: index + 1 })) };
    expect(new TextEncoder().encode(JSON.stringify(large)).length).toBeGreaterThan(64 * 1024);
    await expect(loadStaffOrderDetail(session({ [detailPath]: () => Response.json(large) }), detail.id))
      .resolves.toMatchObject({ kind: 'found' });
    const padded = session({ [detailPath]: () => new Response(`${JSON.stringify(large)}${' '.repeat(512 * 1024)}`) });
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

  it.each([
    ['an extra page key', page([item], { sort: 'placedAt' })],
    ['an extra item key', page([{ ...item, mobile: '01712345678' }])],
    ['a missing item key', page([without(item, 'review')])],
    ['another type', page([{ ...item, orderType: 'STAFF' }])],
    ['another status', page([{ ...item, status: 'SHIPPED' }])],
    ['another review state', page([{ ...item, review: 'ON_HOLD' }])],
    ['another payment', page([{ ...item, paymentMethod: 'ONLINE' }])],
    ['bad money', page([{ ...item, total: '71.2' }])],
  ])('refuses a queue page with %s', (_, body) => {
    expect(projectStaffOrderPage(body)).toBeUndefined();
  });

  it.each([
    ['an extra key', { ...detail, customer: { username: 'sana' } }],
    ['a missing key', without(detail, 'version')],
    ['a negative version', { ...detail, version: -1 }],
    ['a collected payment', { ...detail, payment: { method: 'COD', state: 'COLLECTED' } }],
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
    ['201 history entries', { ...detail, history: Array.from({ length: 201 }, () => detail.history[0]) }],
    ['a history entry without its note key', { ...detail, history: [without(detail.history[0], 'note')] }],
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

describe('Manual review client (Ticket 37 U-F1)', () => {
  const approval = { decision: 'APPROVED', contentsRevision: 1, at: '2026-12-06T10:00:00.123456Z', actor: 'mod.one', reason: null };
  const rejection = { decision: 'REJECTED', contentsRevision: 1, at: '2026-12-06T11:00:00.000001Z', actor: null,
    reason: 'Synthetic: stock could not be confirmed' };
  const cancelled = { status: 'CANCELLED', at: rejection.at, actor: 'mod.one', note: null, byCustomer: false };
  const rejected = { ...detail, version: 1, status: 'CANCELLED', review: 'REJECTED',
    history: [...detail.history, cancelled], reviews: [rejection] };

  it.each([
    ['an approved Order', { ...detail, version: 1, review: 'APPROVED', reviews: [approval] }],
    ['a rejected, Cancelled Order with a deleted reviewer', rejected],
    ['an approval and a later re-review', { ...detail, version: 2, review: 'PENDING',
      reviews: [approval, { ...approval, contentsRevision: 2 }] }],
  ])('accepts %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toEqual(body);
  });

  it.each(['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'])('accepts a %s queue item, and a Cancelled one', (review) => {
    const items = [{ ...item, review }, { ...item, status: 'CANCELLED', review }];
    expect(projectStaffOrderPage(page(items))?.items).toEqual(items);
  });

  it.each([
    ['no reviews key', without(rejected, 'reviews')],
    ['reviews that are not a list', { ...rejected, reviews: {} }],
    ['51 reviews', { ...rejected, reviews: Array.from({ length: 51 }, () => approval) }],
    ['an extra review key', { ...rejected, reviews: [{ ...rejection, note: 'x' }] }],
    ['a missing review key', { ...rejected, reviews: [without(rejection, 'reason')] }],
    ['an unknown decision', { ...rejected, reviews: [{ ...rejection, decision: 'WITHDRAWN' }] }],
    ['revision 0', { ...rejected, reviews: [{ ...rejection, contentsRevision: 0 }] }],
    ['a reason on an approval', { ...rejected, reviews: [{ ...approval, reason: 'x' }] }],
    ['a rejection without a reason', { ...rejected, reviews: [{ ...rejection, reason: null }] }],
    ['a blank rejection reason', { ...rejected, reviews: [{ ...rejection, reason: ' \n ' }] }],
    ['a 501-unit reason', { ...rejected, reviews: [{ ...rejection, reason: 'x'.repeat(501) }] }],
    ['a tab in the reason', { ...rejected, reviews: [{ ...rejection, reason: 'stock\tcheck' }] }],
    ['REJECTED on an Order that is not Cancelled', { ...rejected, status: 'PLACED', history: detail.history }],
    ['REJECTED without a rejection', { ...rejected, reviews: [approval] }],
    ['REJECTED whose last decision is an approval', { ...rejected, reviews: [rejection, approval] }],
    ['APPROVED without an approval', { ...detail, version: 1, review: 'APPROVED', reviews: [] }],
    ['NOT_REQUIRED with a decision', { ...detail, version: 1, review: 'NOT_REQUIRED', reviews: [approval] }],
    ['a bad review instant', { ...rejected, reviews: [{ ...rejection, at: 'today' }] }],
    ['an unknown review state', { ...rejected, review: 'ON_HOLD' }],
    ['an unknown history status', { ...rejected, history: [...detail.history, { ...cancelled, status: 'SHIPPED' }] }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });

  it('accepts a 500-unit reason with a non-BMP character', () => {
    const reason = `${'x'.repeat(498)}😀`;
    expect(projectStaffOrderDetail({ ...rejected, reviews: [{ ...rejection, reason }] })?.reviews[0].reason).toBe(reason);
  });

  it('reads the Review tab with only review=PENDING and its page, listing pending open Orders only', async () => {
    const pending = { ...item, review: 'PENDING' };
    const client = session({ '/api/staff/orders': () => Response.json(page([pending, { ...pending, status: 'CONFIRMED' }])) });
    await expect(loadStaffOrderPage(client, 'REVIEW', 0)).resolves.toMatchObject({ totalItems: 2 });
    expect(client.urls()).toEqual(['/api/staff/orders?review=PENDING&page=0']);
    for (const stray of [{ ...pending, review: 'APPROVED' }, { ...pending, status: 'CANCELLED' }]) {
      const refused = session({ '/api/staff/orders': () => Response.json(page([stray])) });
      await expect(loadStaffOrderPage(refused, 'REVIEW', 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    }
  });

  it('approves with a JSON body of exactly the version and reads the approved detail', async () => {
    const approved = { ...detail, version: 1, review: 'APPROVED', reviews: [approval] };
    const client = session({ [`${detailPath}/approve`]: () => Response.json(approved) });
    await expect(approveStaffOrder(client, detail.id, 0)).resolves.toEqual(approved);
    const [request] = client.api.requests;
    expect([request.method, request.headers.get('Content-Type'), await request.text()])
      .toEqual(['POST', 'application/json', '{"version":0}']);
  });

  it('rejects with a JSON body of exactly the version and reason and reads the Cancelled detail', async () => {
    const client = session({ [`${detailPath}/reject`]: () => Response.json(rejected) });
    await expect(rejectStaffOrder(client, detail.id, 0, rejection.reason)).resolves.toEqual(rejected);
    const [request] = client.api.requests;
    expect([request.method, request.headers.get('Content-Type')]).toEqual(['POST', 'application/json']);
    expect(JSON.parse(await request.text())).toEqual({ version: 0, reason: rejection.reason });
  });

  it.each([
    ['approve', 409, 'STALE_UPDATE'], ['approve', 404, 'NOT_FOUND'], ['reject', 400, 'INVALID_REQUEST'],
    ['reject', 409, 'STALE_UPDATE'],
  ] as const)('keeps only the code of a %s %i refusal', async (command, status, code) => {
    const client = session({ [`${detailPath}/${command}`]: () => apiErrorResponse(status, code) });
    const sent = command === 'approve' ? approveStaffOrder(client, detail.id, 0) : rejectStaffOrder(client, detail.id, 0, 'x');
    await expect(sent).rejects.toMatchObject({ code, status });
  });

  it('refuses a command answer for another Order', async () => {
    const client = session({ [`${detailPath}/approve`]: () => Response.json({ ...staffOrderBody(2), guestAccess: null }) });
    await expect(approveStaffOrder(client, detail.id, 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('merges History by time to the microsecond, a decision before a status change at the same time', () => {
    const order = projectStaffOrderDetail({ ...rejected, history: [
      detail.history[0], { status: 'CONFIRMED', at: '2026-12-06T10:00:00.123457Z', actor: 'mod.one', note: null, byCustomer: false }, cancelled,
    ], reviews: [approval, rejection] }) as StaffOrderDetail;
    expect(staffOrderTimeline(order).map((line) => line.kind === 'review' ? line.entry.decision
      : line.kind === 'status' ? line.entry.status : 'ASSIGNMENT'))
      .toEqual(['PLACED', 'APPROVED', 'CONFIRMED', 'REJECTED', 'CANCELLED']);
  });
});

describe('Dispatch client (Ticket 40 U-F1)', () => {
  const personId = '0b9e9c58-6f3c-4c35-9a52-6e5f6a3d1c01';
  const otherId = '0b9e9c58-6f3c-4c35-9a52-6e5f6a3d1c02';
  const readyAt = '2026-12-06T11:00:00.000001Z';
  const ready = { ...confirmed, version: 2, status: 'READY_FOR_DELIVERY',
    history: [...confirmed.history, { status: 'READY_FOR_DELIVERY', at: readyAt, actor: 'owner.admin', note: null, byCustomer: false }],
    deliveryPerson: { username: 'rider.one', eligible: true },
    assignments: [{ deliveryPerson: 'rider.one', at: readyAt, actor: 'owner.admin' }] };
  const people = { items: [{ id: personId, username: 'rider.one' }, { id: otherId, username: 'rider.two' }], totalItems: 2 };

  it('reads the picker list with a GET and keeps exactly its contract keys', async () => {
    const client = session({ '/api/staff/delivery-people': () => Response.json(people) });
    await expect(loadDeliveryPeople(client)).resolves.toEqual(people);
    expect(client.urls()).toEqual(['/api/staff/delivery-people']);
    expect(client.api.requests[0].method).toBe('GET');
  });

  it('reads a full picker list of 200 people with the longest usernames, which exceeds the default 16 KiB bound', async () => {
    const items = Array.from({ length: 200 }, (_, index) => ({ id: personId, username: `${String(index).padStart(3, '0')}${'r'.repeat(47)}` }));
    const body = { items, totalItems: 200 };
    expect(JSON.stringify(body).length).toBeGreaterThan(16 * 1024);
    const client = session({ '/api/staff/delivery-people': () => Response.json(body) });
    await expect(loadDeliveryPeople(client)).resolves.toEqual(body);
  });

  it.each([
    ['an extra key', { ...people, page: 0 }],
    ['an extra person key', { items: [{ id: personId, username: 'rider.one', role: 'DELIVERY_PERSON' }], totalItems: 1 }],
    ['an upper-case id', { items: [{ id: personId.toUpperCase(), username: 'rider.one' }], totalItems: 1 }],
    ['an empty username', { items: [{ id: personId, username: '' }], totalItems: 1 }],
    ['a count that disagrees under the cap', { ...people, totalItems: 3 }],
    ['a count below the items', { ...people, totalItems: 1 }],
    ['more than 200 people', { items: Array.from({ length: 201 }, (_, index) => ({ id: personId, username: `r${index}` })), totalItems: 201 }],
  ])('refuses a picker list with %s', (_, body) => {
    expect(projectDeliveryPeople(body)).toBeUndefined();
  });

  it('accepts a full picker list whose count says more people exist', () => {
    const items = Array.from({ length: 200 }, (_, index) => ({ id: personId, username: `rider.${String(index).padStart(3, '0')}` }));
    expect(projectDeliveryPeople({ items, totalItems: 250 })).toEqual({ items, totalItems: 250 });
  });

  it.each([
    ['ready', markReadyForDelivery, `${detailPath}/ready`],
    ['assignment', changeDeliveryPerson, `${detailPath}/assignment`],
  ] as const)('posts %s with a JSON body of exactly the version and person, and reads the detail', async (_, command, path) => {
    const client = session({ [path]: () => Response.json(ready) });
    await expect(command(client, detail.id, 1, personId)).resolves.toEqual(ready);
    expect(client.urls()).toEqual([path]);
    const request = client.api.requests[0];
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(await request.text()).toBe(`{"version":1,"deliveryPersonId":"${personId}"}`);
  });

  it.each([[409, 'STALE_UPDATE'], [404, 'NOT_FOUND'], [403, 'ACCESS_DENIED']])('keeps only the code of a %i ready refusal',
    async (status, code) => {
      const client = session({ [`${detailPath}/ready`]: () => apiErrorResponse(status, code) });
      await expect(markReadyForDelivery(client, detail.id, 1, personId)).rejects.toEqual(new ApiError(code, status));
    });

  it('accepts the assignee and assignments of Ready, changed and Out for delivery Orders', () => {
    expect(projectStaffOrderDetail(ready)).toEqual(ready);
    const changed = { ...ready, version: 3, deliveryPerson: { username: 'rider.two', eligible: false },
      assignments: [...ready.assignments, { deliveryPerson: 'rider.two', at: '2026-12-06T11:05:00Z', actor: null }] };
    expect(projectStaffOrderDetail(changed)).toEqual(changed);
    const out = { ...changed, version: 4, status: 'OUT_FOR_DELIVERY',
      history: [...changed.history, { status: 'OUT_FOR_DELIVERY', at: '2026-12-06T12:00:00Z', actor: 'rider.two', note: null, byCustomer: false }] };
    expect(projectStaffOrderDetail(out)).toEqual(out);
  });

  it.each([
    ['no deliveryPerson key', without(ready, 'deliveryPerson')],
    ['no assignments key', without(ready, 'assignments')],
    ['a Ready Order with no assignee', { ...ready, deliveryPerson: null }],
    ['an assignee without assignments', { ...ready, assignments: [] }],
    ['a Confirmed Order with an assignee', { ...confirmed, deliveryPerson: ready.deliveryPerson, assignments: [] }],
    ['an extra assignee key', { ...ready, deliveryPerson: { ...ready.deliveryPerson, id: personId } }],
    ['a non-boolean eligibility', { ...ready, deliveryPerson: { username: 'rider.one', eligible: 'yes' } }],
    ['an assignment with an extra key', { ...ready, assignments: [{ ...ready.assignments[0], reason: null }] }],
    ['an assignment with a bad time', { ...ready, assignments: [{ ...ready.assignments[0], at: 'yesterday' }] }],
    ['an assignment with an empty username', { ...ready, assignments: [{ ...ready.assignments[0], deliveryPerson: '' }] }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });

  it('tells the first assignee on the Ready line and every later assignment on its own line, by time', () => {
    const order = projectStaffOrderDetail({ ...ready, version: 4,
      assignments: [{ ...ready.assignments[0], deliveryPerson: null }, { deliveryPerson: 'rider.two', at: readyAt, actor: 'mod.one' },
        { deliveryPerson: 'rider.one', at: '2026-12-06T11:30:00Z', actor: 'mod.one' }] }) as StaffOrderDetail;
    expect(staffOrderTimeline(order).map((line) => line.kind === 'assignment' ? `to ${line.entry.deliveryPerson}`
      : line.kind === 'status' ? `${line.entry.status}${line.deliveryPerson === undefined ? '' : ` (${line.deliveryPerson})`}`
        : line.kind === 'review' ? line.entry.decision : 'REVISION'))
      .toEqual(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY (null)', 'to rider.two', 'to rider.one']);
  });

  it('uses the brand chip for the delivery statuses', () => {
    expect(statusChipClass('READY_FOR_DELIVERY')).toBe('chip chip-brand');
    expect(statusChipClass('OUT_FOR_DELIVERY')).toBe('chip chip-brand');
    expect(statusChipClass('CONFIRMED')).toBe('chip chip-info');
  });
});

describe('Delivery outcomes client (Ticket 41 U-F4)', () => {
  const personId = '0b9e9c58-6f3c-4c35-9a52-6e5f6a3d1c01';
  const at = '2026-12-06T11:00:00.000001Z';
  const entry = (status: string, actor: string | null = 'rider.one', note: string | null = null) => ({ status, at, actor, note, byCustomer: false });
  const dispatched = { ...confirmed, version: 3, status: 'OUT_FOR_DELIVERY',
    history: [...confirmed.history, entry('READY_FOR_DELIVERY', 'owner.admin'), entry('OUT_FOR_DELIVERY')],
    deliveryPerson: { username: 'rider.one', eligible: true },
    assignments: [{ deliveryPerson: 'rider.one', at, actor: 'owner.admin' }] };
  const failed = { ...dispatched, version: 4, status: 'FAILED_DELIVERY',
    history: [...dispatched.history, entry('FAILED_DELIVERY', 'rider.one', 'Nobody home\nCalled twice')] };

  it('keeps the note of a Failed history entry, line feed included, and null on every other entry', () => {
    const order = projectStaffOrderDetail(failed) as StaffOrderDetail;
    expect(order.history.map((line) => line.note)).toEqual([null, null, null, null, 'Nobody home\nCalled twice']);
  });

  it.each([
    ['a Failed entry without a note', { ...failed, history: [...dispatched.history, entry('FAILED_DELIVERY')] }],
    ['a Failed entry with a blank note', { ...failed, history: [...dispatched.history, entry('FAILED_DELIVERY', 'rider.one', '  ')] }],
    ['a Failed entry with a 501-character note', { ...failed, history: [...dispatched.history, entry('FAILED_DELIVERY', 'rider.one', 'x'.repeat(501))] }],
    ['a Failed entry with a tab in its note', { ...failed, history: [...dispatched.history, entry('FAILED_DELIVERY', 'rider.one', 'a\tb')] }],
    ['a note on a Delivered entry', { ...failed, status: 'DELIVERED', history: [...dispatched.history, entry('DELIVERED', 'rider.one', 'x')] }],
    ['a note on the placement', { ...failed, history: [{ ...failed.history[0], note: 'x' }, ...failed.history.slice(1)] }],
    ['a Failed Order with no assignee', { ...failed, deliveryPerson: null, assignments: [] }],
    ['a Delivered Order with no assignee', { ...failed, status: 'DELIVERED', deliveryPerson: null, assignments: [],
      history: [...dispatched.history, entry('DELIVERED')] }],
    ['a Returned Order with no assignee', { ...failed, status: 'RETURNED', deliveryPerson: null, assignments: [],
      history: [...failed.history, entry('RETURNED', 'owner.admin')] }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });

  it('accepts Delivered and Returned Orders with their assignee', () => {
    const delivered = { ...dispatched, version: 4, status: 'DELIVERED', history: [...dispatched.history, entry('DELIVERED')] };
    const returned = { ...failed, version: 5, status: 'RETURNED', history: [...failed.history, entry('RETURNED', 'owner.admin')] };
    expect(projectStaffOrderDetail(delivered)).toEqual(delivered);
    expect(projectStaffOrderDetail(returned)).toEqual(returned);
  });

  it('loads a detail with 200 history entries and refuses 51 reviews', () => {
    const history = [dispatched.history[0], ...Array.from({ length: 199 }, () => entry('FAILED_DELIVERY', 'rider.one', 'x'))];
    expect(projectStaffOrderDetail({ ...failed, history })).toBeDefined();
    const reviewed = { ...failed, review: 'APPROVED', reviews: Array.from({ length: 51 }, () =>
      ({ decision: 'APPROVED', contentsRevision: 1, at, actor: 'mod.one', reason: null })) };
    expect(projectStaffOrderDetail(reviewed)).toBeUndefined();
  });

  it('accepts a detail of 100 failed attempts with maximum-length 3-byte notes, about 150 KB', async () => {
    const note = 'অ'.repeat(500);
    const history = [dispatched.history[0], ...Array.from({ length: 100 }, () => entry('FAILED_DELIVERY', 'rider.one', note))];
    const body = { ...failed, history };
    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeGreaterThan(128 * 1024);
    await expect(loadStaffOrderDetail(session({ [detailPath]: () => Response.json(body) }), detail.id))
      .resolves.toMatchObject({ kind: 'found' });
  });

  it('shows a failure as danger, Delivered as success and Returned as the neutral chip', () => {
    expect([statusChipClass('FAILED_DELIVERY'), statusChipClass('DELIVERED'), statusChipClass('RETURNED')])
      .toEqual(['chip chip-danger', 'chip chip-success', 'chip']);
  });

  it('reads the Failed delivery tab with only its status and page', async () => {
    const client = session({ '/api/staff/orders': () => Response.json(page([{ ...item, status: 'FAILED_DELIVERY' }])) });
    await loadStaffOrderPage(client, 'FAILED_DELIVERY', 0);
    expect(client.urls()).toEqual(['/api/staff/orders?status=FAILED_DELIVERY&page=0']);
    const other = session({ '/api/staff/orders': () => Response.json(page([item])) });
    await expect(loadStaffOrderPage(other, 'FAILED_DELIVERY', 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([
    ['retry', 'retry', () => arrangeRetry, `{"version":4,"deliveryPersonId":"${personId}"}`],
    ['returned', 'returned', () => recordReturn, '{"version":4}'],
    ['failed', 'failed', () => recordFailedAttempt, '{"version":4,"note":"Nobody home"}'],
  ] as const)('posts %s with exactly its body, reads the detail and never retries a refusal', async (_, name, pick, body) => {
    const path = `${detailPath}/${name}`;
    const client = session({ [path]: () => Response.json(failed) });
    const command = pick() as (...args: unknown[]) => Promise<unknown>;
    const args = name === 'retry' ? [personId] : name === 'failed' ? ['Nobody home'] : [];
    await expect(command(client, detail.id, 4, ...args)).resolves.toEqual(failed);
    const request = client.api.requests[0];
    expect([request.method, request.headers.get('Content-Type'), await request.text()]).toEqual(['POST', 'application/json', body]);
    const refused = session({ [path]: () => apiErrorResponse(409, 'STALE_UPDATE') });
    await expect(command(refused, detail.id, 4, ...args)).rejects.toEqual(new ApiError('STALE_UPDATE', 409));
    expect(refused.api.requests).toHaveLength(1);
  });

  it('refuses a command answer for another Order', async () => {
    const client = session({ [`${detailPath}/returned`]: () => Response.json({ ...staffOrderBody(2), guestAccess: null }) });
    await expect(recordReturn(client, detail.id, 4)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});

describe('Staff cancellation client (Ticket 38 U-F5)', () => {
  const at = '2026-12-06T12:00:00.000001Z';
  const cancelledBy = (note: string | null, actor: string | null, byCustomer: boolean) => ({ ...confirmed, version: 2, status: 'CANCELLED',
    history: [...confirmed.history, { status: 'CANCELLED', at, actor, note, byCustomer }] });

  it('keeps byCustomer and the staff reason on a CANCELLED entry only', () => {
    const customer = projectStaffOrderDetail(cancelledBy(null, null, true)) as StaffOrderDetail;
    expect(customer.history.map((line) => line.byCustomer)).toEqual([false, false, true]);
    const staff = projectStaffOrderDetail(cancelledBy('Out of stock\nSorry', 'mod.one', false)) as StaffOrderDetail;
    expect(staff.history.at(-1)).toEqual({ status: 'CANCELLED', at, actor: 'mod.one', note: 'Out of stock\nSorry', byCustomer: false });
    expect(projectStaffOrderDetail(cancelledBy(null, 'mod.one', false))).toBeDefined();
  });

  it.each([
    ['a customer cancellation with an actor', cancelledBy(null, 'k.one', true)],
    ['a customer cancellation with a note', cancelledBy('why', null, true)],
    ['a staff reason that is blank', cancelledBy('  ', 'mod.one', false)],
    ['a staff reason of 501 characters', cancelledBy('x'.repeat(501), 'mod.one', false)],
    ['a staff reason with a tab', cancelledBy('a\tb', 'mod.one', false)],
    ['a byCustomer on a Confirmed entry', { ...confirmed, history: [{ ...confirmed.history[0] }, { ...confirmed.history[1], byCustomer: true }] }],
    ['a string byCustomer', cancelledBy(null, null, 'true' as unknown as boolean)],
    ['no byCustomer key', { ...confirmed, history: [{ status: 'PLACED', at: confirmed.history[0].at, actor: null, note: null }] }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });

  it('posts exactly { version, reason }, reads the Cancelled detail and never retries a refusal', async () => {
    const answer = cancelledBy('Out of stock', 'owner.admin', false);
    const client = session({ [`${detailPath}/cancel`]: () => Response.json(answer) });
    await expect(cancelStaffOrder(client, detail.id, 1, 'Out of stock')).resolves.toEqual(answer);
    const [request] = client.api.requests;
    expect([request.method, new URL(request.url).pathname, request.headers.get('Content-Type'), await request.clone().text()])
      .toEqual(['POST', `${detailPath}/cancel`, 'application/json', '{"version":1,"reason":"Out of stock"}']);
    const stale = session({ [`${detailPath}/cancel`]: () => apiErrorResponse(409, 'STALE_UPDATE') });
    await expect(cancelStaffOrder(stale, detail.id, 1, 'x')).rejects.toMatchObject({ code: 'STALE_UPDATE', status: 409 });
    expect(stale.api.requests).toHaveLength(1);
    const invalid = session({ [`${detailPath}/cancel`]: () => apiErrorResponse(400, 'VALIDATION_FAILED') });
    await expect(cancelStaffOrder(invalid, detail.id, 1, 'x')).rejects.toMatchObject({ status: 400 });
    const other = session({ [`${detailPath}/cancel`]: () => Response.json({ ...answer, id: staffOrderBody(2).id }) });
    await expect(cancelStaffOrder(other, detail.id, 1, 'x')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('Cash collection client (Ticket 42 U-F1)', () => {
  const at = '2026-12-10T08:00:00Z';
  const entryAt = (status: string, actor: string | null) => ({ status, at, actor, note: null as string | null,
    byCustomer: false });
  const out = { ...confirmed, version: 5, status: 'OUT_FOR_DELIVERY',
    history: [...confirmed.history, entryAt('READY_FOR_DELIVERY', 'owner.admin'), entryAt('OUT_FOR_DELIVERY', 'rider.one')],
    deliveryPerson: { username: 'rider.one', eligible: true },
    assignments: [{ deliveryPerson: 'rider.one', at, actor: 'owner.admin' }] };
  const delivered = { ...out, version: 6, status: 'DELIVERED', history: [...out.history, entryAt('DELIVERED', 'rider.one')] };
  const active = { amount: '71.25', collectedAt: '2026-12-10T08:00:00Z', recordedAt: '2026-12-10T09:00:00Z', actor: 'mod.one',
    note: null as string | null, voidedAt: null as string | null, voidedBy: null as string | null, voidReason: null as string | null };
  const voided = { ...active, amount: '712.50', note: 'Typed ten times.', voidedAt: '2026-12-10T09:30:00Z', voidedBy: 'admin.a',
    voidReason: 'Typed 712.50 instead of 71.25.' };
  const payment = (over: Record<string, unknown> = {}) => ({ ...delivered.payment, ...over });
  const collected = (entry: Record<string, unknown> = active, over: Record<string, unknown> = {}) =>
    ({ ...delivered, version: 7, payment: payment({ state: 'COLLECTED', collected: entry.amount, collections: [entry], refundable: entry.amount, ...over }) });

  it('reads the not collected payment, the collected one and a shortfall or an excess in minor units', () => {
    expect(projectStaffOrderDetail(delivered)?.payment).toEqual(delivered.payment);
    expect(projectStaffOrderDetail(collected())?.payment)
      .toEqual({ ...delivered.payment, state: 'COLLECTED', collected: '71.25', refundable: '71.25', collections: [active] });
    const short = collected({ ...active, amount: '55.25', note: 'Gave a discount.' });
    expect(projectStaffOrderDetail(short)?.payment.excess).toBe('0.00');
    const over = collected({ ...active, amount: '75.25', note: 'No change.' }, { excess: '4.00' });
    expect(projectStaffOrderDetail(over)?.payment).toMatchObject({ collected: '75.25', excess: '4.00' });
  });

  it('keeps the key order of the payment and of an entry', () => {
    const order = projectStaffOrderDetail(collected());
    expect(Object.keys(order?.payment ?? {})).toEqual(['method', 'state', 'payable', 'collected', 'excess', 'collections',
      'refunded', 'openRefund', 'refundable', 'minApproval', 'ownOrder', 'refunds']);
    expect(Object.keys(order?.payment.collections[0] ?? {})).toEqual(
      ['amount', 'collectedAt', 'recordedAt', 'actor', 'note', 'voidedAt', 'voidedBy', 'voidReason']);
  });

  it('reads voided entries beside the active one, and a voided one alone as not collected', () => {
    const both = collected(active, { collections: [voided, active] });
    expect(projectStaffOrderDetail(both)?.payment.collections).toEqual([voided, active]);
    const none = { ...delivered, payment: payment({ collections: [voided] }) };
    expect(projectStaffOrderDetail(none)?.payment).toMatchObject({ state: 'NOT_COLLECTED', collected: '0.00', collections: [voided] });
  });

  it('accepts a null actor and voider (a deleted user) and 500-unit notes', () => {
    const gone = collected({ ...active, actor: null }, { collections: [{ ...voided, voidedBy: null }, { ...active, actor: null, note: 'n'.repeat(500) }] });
    expect(projectStaffOrderDetail(gone)).toBeDefined();
  });

  it.each([
    ['the old two-key payment', () => ({ ...delivered, payment: { method: 'COD', state: 'NOT_COLLECTED' } })],
    ['an extra payment key', () => ({ ...delivered, payment: payment({ reference: 'x' }) })],
    ['another method', () => ({ ...delivered, payment: payment({ method: 'ONLINE' }) })],
    ['a payable other than the total', () => ({ ...delivered, payment: payment({ payable: '71.26' }) })],
    ['bad money', () => ({ ...delivered, payment: payment({ collected: '0' }) })],
    ['collected state without an active entry', () => ({ ...delivered, payment: payment({ state: 'COLLECTED' }) })],
    ['not collected with an active entry', () => ({ ...delivered, payment: payment({ collected: '71.25', collections: [active] }) })],
    ['two active entries', () => collected(active, { collections: [active, { ...active, recordedAt: '2026-12-10T09:05:00Z' }] })],
    ['a collected figure that is not the active amount', () => collected(active, { collected: '71.24' })],
    ['an excess that is not the difference', () => collected({ ...active, amount: '75.25', note: 'x' }, { excess: '0.00' })],
    ['an excess without a surplus', () => collected(active, { excess: '1.00' })],
    ['an entry with an extra key', () => collected({ ...active, method: 'CASH' })],
    ['an entry without a key', () => collected(without(active, 'note'))],
    ['a zero amount', () => collected({ ...active, amount: '0.00' }, { collected: '0.00' })],
    ['an amount with one decimal', () => collected({ ...active, amount: '71.2' })],
    ['an unreadable instant', () => collected({ ...active, collectedAt: 'yesterday' })],
    ['an empty note', () => collected({ ...active, note: '' })],
    ['a 501-unit note', () => collected({ ...active, note: 'n'.repeat(501) })],
    ['an over-long actor', () => collected({ ...active, actor: 'a'.repeat(51) })],
    ['a voided entry without a reason', () => collected(active, { collections: [{ ...voided, voidReason: null }, active] })],
    ['a void reason on an active entry', () => collected({ ...active, voidReason: 'x' })],
    ['a voider on an active entry', () => collected({ ...active, voidedBy: 'admin.a' })],
    ['a voided entry with a bad instant', () => collected(active, { collections: [{ ...voided, voidedAt: 'yesterday' }, active] })],
  ])('refuses a detail with %s', (_, build) => {
    expect(projectStaffOrderDetail(build())).toBeUndefined();
  });

  it('reads Cash to record as ?collection=DUE and refuses an item that is not Delivered', async () => {
    const dueItem = { ...item, status: 'DELIVERED' };
    const client = session({ '/api/staff/orders': () => Response.json(page([dueItem])) });
    await expect(loadStaffOrderPage(client, 'CASH_TO_RECORD', 0))
      .resolves.toMatchObject({ items: [dueItem] });
    expect(client.urls()).toEqual(['/api/staff/orders?collection=DUE&page=0']);
    const other = session({ '/api/staff/orders': () => Response.json(page([item])) });
    await expect(loadStaffOrderPage(other, 'CASH_TO_RECORD', 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('posts the record with exactly its four keys, reads the detail and never retries a refusal', async () => {
    const path = `/api/staff/orders/${delivered.id}/collection`;
    const client = session({ [path]: () => Response.json(collected()) });
    await expect(recordCollection(client, delivered.id, 6, { amount: '71.25', collectedAt: '2026-12-10T08:00:00Z', note: null }))
      .resolves.toEqual(collected());
    const request = client.api.requests[0];
    expect([request.method, request.headers.get('Content-Type'), await request.text()]).toEqual(['POST', 'application/json',
      '{"version":6,"amount":"71.25","collectedAt":"2026-12-10T08:00:00Z","note":null}']);
    const refused = session({ [path]: () => apiErrorResponse(409, 'STALE_UPDATE') });
    await expect(recordCollection(refused, delivered.id, 6, { amount: '71.25', collectedAt: '2026-12-10T08:00:00Z', note: 'x' }))
      .rejects.toEqual(new ApiError('STALE_UPDATE', 409));
    expect(refused.api.requests).toHaveLength(1);
  });

  it('posts the void with exactly its two keys, reads the detail and never retries a refusal', async () => {
    const path = `/api/staff/orders/${delivered.id}/collection/void`;
    const answer = { ...delivered, version: 8, payment: payment({ collections: [voided] }) };
    const client = session({ [path]: () => Response.json(answer) });
    await expect(voidCollection(client, delivered.id, 7, 'Typed it twice.')).resolves.toEqual(answer);
    const request = client.api.requests[0];
    expect([request.method, request.headers.get('Content-Type'), await request.text()])
      .toEqual(['POST', 'application/json', '{"version":7,"reason":"Typed it twice."}']);
    const refused = session({ [path]: () => apiErrorResponse(400, 'INVALID_REQUEST') });
    await expect(voidCollection(refused, delivered.id, 7, 'x')).rejects.toEqual(new ApiError('INVALID_REQUEST', 400));
    expect(refused.api.requests).toHaveLength(1);
  });

  it('refuses a collection answer for another Order', async () => {
    const path = `/api/staff/orders/${delivered.id}/collection`;
    const client = session({ [path]: () => Response.json({ ...collected(), id: staffOrderBody(2).id }) });
    await expect(recordCollection(client, delivered.id, 6, { amount: '71.25', collectedAt: '2026-12-10T08:00:00Z', note: null }))
      .rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});

describe('Cash amounts and notes (Ticket 42 U-F1)', () => {
  it.each([
    ['316', 31600n], ['316.5', 31650n], ['316.50', 31650n], ['0.01', 1n], ['  71.25 ', null], [' 316', null], ['316 ', null], ['0', null], ['0.00', null],
    ['', null], ['-1', null], ['1.234', null], ['316.', null], ['.5', null], ['٣١٦', null], ['1e3', null], ['012', null],
    ['99999999999.99', 9999999999999n], ['100000000000', null],
  ])('reads the typed amount %j as %s minor units', (typed, minor) => {
    expect(collectionAmountMinor(typed)).toBe(minor);
  });

  it('converts money to minor units and back without floating point', () => {
    expect(moneyMinor('99999999999.99')).toBe(9999999999999n);
    expect(minorMoney(9999999999999n)).toBe('99999999999.99');
    expect(minorMoney(5n)).toBe('0.05');
    expect(minorMoney(moneyMinor('316.00'))).toBe('316.00');
  });

  it.each([
    ['316.00', '316.00', '', null], ['316', '316.00', '   ', null], ['316.0', '316.00', '', null],
    ['315.99', '316.00', '', 'required'], ['315.99', '316.00', '  \t ', 'required'], ['3160', '316.00', '', 'required'],
    ['', '316.00', '', null], ['abc', '316.00', '', null], ['0', '316.00', '', null],
    ['315.99', '316.00', 'Discount.', null], ['316', '316.00', 'Paid in full.', null],
    ['316', '316.00', 'x'.repeat(501), 'tooLong'], ['316', '316.00', 'a\u0007b', 'control'],
  ])('answers %j against %j with note %j: %j', (amount, payable, note, problem) => {
    expect(collectionNoteProblem(amount, payable, note)).toBe(problem);
  });
});

describe('Order revisions client (Ticket 39 U-F1)', () => {
  const at = '2026-12-06T11:00:00.000001Z';
  const second = { ...detail.lines[0], line: 2, name: 'Second', quantity: 1, originalQuantity: 1, lineTotal: '27.00', originalLineTotal: '27.00' };
  const two = { ...detail, lines: [detail.lines[0], second],
    summary: { ...detail.summary, items: '81.00', total: '98.25', originalTotal: '98.25' },
    payment: { ...detail.payment, payable: '98.25' } };
  const change = { line: 1, from: 2, to: 1 };
  const revised = { ...two, version: 1, revision: 2,
    lines: [{ ...two.lines[0], quantity: 1, lineTotal: '27.00' }, second],
    summary: { ...two.summary, items: '54.00', total: '71.25' }, payment: { ...two.payment, payable: '71.25' },
    revisions: [{ revision: 2, at, actor: 'mod.one', note: 'Customer agreed by phone', changes: [change] }] };
  const removed = { ...revised, lines: [revised.lines[0], { ...second, quantity: 0, lineTotal: '0.00' }],
    revisions: [{ ...revised.revisions[0], changes: [change, { line: 2, from: 1, to: 0 }] }] };
  /** `revised` holding `count` revisions, each with a well-formed entry. */
  const holding = (count: number) => ({ ...revised, revision: count + 1,
    revisions: Array.from({ length: count }, (_, index) => ({ ...revised.revisions[0], revision: index + 2 })) });

  it('sends only { version, changes, note } to the revise path and returns the revised detail', async () => {
    const client = session({ [`${detailPath}/revise`]: () => Response.json(revised) });
    const result = await reviseStaffOrder(client, detail.id, 0, [{ line: 1, quantity: 1 }], 'Customer agreed by phone');
    expect(result.revision).toBe(2);
    expect(client.api.requests).toHaveLength(1);
    expect(client.api.requests[0].method).toBe('POST');
    expect(new URL(client.api.requests[0].url).pathname).toBe(`${detailPath}/revise`);
    expect(JSON.parse(await client.api.requests[0].text())).toEqual({
      version: 0, changes: [{ line: 1, quantity: 1 }], note: 'Customer agreed by phone' });
  });

  it('reads revision 1 with no revisions and the original total equal to the total', () => {
    const read = projectStaffOrderDetail(two) as StaffOrderDetail;
    expect([read.revision, read.revisions, read.summary.originalTotal, read.lines[0].originalLineTotal])
      .toEqual([1, [], '98.25', '54.00']);
  });

  it('reads a reduced and a removed line, with their revision entries', () => {
    const read = projectStaffOrderDetail(removed) as StaffOrderDetail;
    expect(read.lines.map((line) => [line.quantity, line.originalQuantity, line.lineTotal, line.originalLineTotal]))
      .toEqual([[1, 2, '27.00', '54.00'], [0, 1, '0.00', '27.00']]);
    expect(read.revisions[0].changes).toEqual([change, { line: 2, from: 1, to: 0 }]);
  });

  it.each([
    ['a missing revision', without(revised, 'revision')],
    ['a missing revisions list', without(revised, 'revisions')],
    ['a revision count that disagrees with the list', { ...revised, revision: 3 }],
    ['21 revisions, one above the cap', holding(21)],
    ['an original total below the total', { ...revised, summary: { ...revised.summary, originalTotal: '70.00' } }],
    ['a missing original total', { ...revised, summary: without(revised.summary, 'originalTotal') }],
    ['a quantity above the original', { ...revised, lines: [{ ...revised.lines[0], quantity: 3 }, second] }],
    ['a removed line with a line total', { ...removed, lines: [removed.lines[0], { ...removed.lines[1], lineTotal: '27.00' }] }],
    ['a duplicate line number', { ...revised, lines: [revised.lines[0], { ...second, line: 1 }] }],
    ['a revision entry with an extra key', { ...revised, revisions: [{ ...revised.revisions[0], extra: 1 }] }],
    ['a revision entry with the wrong number', { ...revised, revisions: [{ ...revised.revisions[0], revision: 3 }] }],
    ['a revision entry with an empty note', { ...revised, revisions: [{ ...revised.revisions[0], note: '' }] }],
    ['a change that raises a quantity', { ...revised, revisions: [{ ...revised.revisions[0], changes: [{ line: 1, from: 1, to: 2 }] }] }],
    ['a change to a line that does not exist', { ...revised, revisions: [{ ...revised.revisions[0], changes: [{ line: 9, from: 2, to: 1 }] }] }],
    ['changes out of order', { ...removed, revisions: [{ ...removed.revisions[0], changes: [removed.revisions[0].changes[1], change] }] }],
    ['no changes', { ...revised, revisions: [{ ...revised.revisions[0], changes: [] }] }],
    ['a payable that is not the total', { ...revised, payment: { ...revised.payment, payable: '98.25' } }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });

  it('allows 20 revisions and no more', () => {
    expect(maxRevisions).toBe(20);
    expect(projectStaffOrderDetail(holding(20))?.revision).toBe(21);
  });

  it('places each revision in the History by time, after the status entries of the same time', () => {
    const order = projectStaffOrderDetail(revised) as StaffOrderDetail;
    expect(staffOrderTimeline(order).map((line) => line.kind)).toEqual(['status', 'revision']);
  });
});

describe('Refund client (Ticket 35 U-F1)', () => {
  const at = '2026-12-10T08:00:00Z';
  const entryAt = (status: string, actor: string | null) => ({ status, at, actor, note: null as string | null, byCustomer: false });
  const delivered = { ...confirmed, version: 6, status: 'DELIVERED',
    history: [...confirmed.history, entryAt('READY_FOR_DELIVERY', 'owner.admin'), entryAt('OUT_FOR_DELIVERY', 'rider.one'),
      entryAt('DELIVERED', 'rider.one')],
    deliveryPerson: { username: 'rider.one', eligible: true },
    assignments: [{ deliveryPerson: 'rider.one', at, actor: 'owner.admin' }] };
  const collection = { amount: '75.25', collectedAt: at, recordedAt: '2026-12-10T09:00:00Z', actor: 'mod.one',
    note: 'No change.', voidedAt: null as string | null, voidedBy: null as string | null, voidReason: null as string | null };
  const request = (over: Record<string, unknown> = {}) => ({
    id: '6d1f4c52-2a0b-4a1e-8f55-0f5a1b7c9e01', source: 'CUSTOMER', state: 'PENDING_REVIEW', requestedAmount: '75.25',
    customerReason: 'Box arrived damaged', requestedAt: '2026-12-10T10:00:00Z', approvedAmount: null, decisionReason: null,
    decidedBy: null, decidedAt: null, refund: null, ...over }) as Record<string, unknown>;
  const approved = (over: Record<string, unknown> = {}) => request({ state: 'APPROVED', approvedAmount: '20.00',
    decisionReason: 'Damage confirmed.', decidedBy: 'mod.one', decidedAt: '2026-12-10T11:00:00Z', ...over });
  const rejected = (over: Record<string, unknown> = {}) => request({ state: 'REJECTED', decisionReason: 'Seal intact.',
    decidedBy: 'mod.one', decidedAt: '2026-12-10T11:00:00Z', ...over });
  const record = (over: Record<string, unknown> = {}) => ({ amount: '50.00', refundedOn: '2026-12-11', reference: 'Cash receipt 0142',
    note: null as string | null, recordedBy: 'mod.one', recordedAt: '2026-12-11T09:00:00Z', ...over });
  const completed = (over: Record<string, unknown> = {}, refund: Record<string, unknown> = {}) => approved({
    id: 'c2c2c2c2-2a0b-4a1e-8f55-0f5a1b7c9e04', state: 'COMPLETED', approvedAmount: '50.00', refund: record(refund), ...over });
  const withdrawn = (over: Record<string, unknown> = {}) => request({ source: 'COLLECTION_EXCESS', state: 'WITHDRAWN',
    requestedAmount: '4.00', customerReason: null, decidedBy: 'admin.a', decidedAt: '2026-12-10T11:00:00Z', ...over });
  const refundFields = (refunds: Record<string, unknown>[], over: Record<string, unknown> = {}) => ({
    refunded: '0.00', openRefund: '0.00', refundable: '75.25', minApproval: null as string | null, ownOrder: false, refunds, ...over });
  /** The Delivered Order with 75.25 collected (4.00 excess) and the refund half `fields`. */
  const order = (fields: Record<string, unknown> = refundFields([]), over: Record<string, unknown> = {}) => ({ ...delivered, version: 7,
    payment: { ...delivered.payment, state: 'COLLECTED', collected: '75.25', excess: '4.00', collections: [collection], ...fields, ...over } });

  it('reads no request, a pending request with the excess floor, an approved, a rejected and a withdrawn one', () => {
    expect(projectStaffOrderDetail(order())?.payment).toMatchObject({ openRefund: '0.00', refundable: '75.25', minApproval: null, refunds: [] });
    const pending = refundFields([request()], { openRefund: '75.25', refundable: '0.00', minApproval: '4.00' });
    expect(projectStaffOrderDetail(order(pending))?.payment).toMatchObject({ openRefund: '75.25', minApproval: '4.00' });
    const plain = refundFields([request()], { openRefund: '75.25', refundable: '0.00', minApproval: '0.01' });
    expect(projectStaffOrderDetail(order(plain))?.payment.minApproval).toBe('0.01');
    const open = refundFields([rejected({ id: 'a0a0a0a0-2a0b-4a1e-8f55-0f5a1b7c9e02' }), approved()],
      { openRefund: '20.00', refundable: '55.25', minApproval: '4.00', ownOrder: true });
    const read = projectStaffOrderDetail(order(open))?.payment;
    expect(read?.refunds.map((entry) => entry.state)).toEqual(['REJECTED', 'APPROVED']);
    expect(read?.ownOrder).toBe(true);
    expect(projectStaffOrderDetail(order(refundFields([withdrawn()])))?.payment.refunds[0].state).toBe('WITHDRAWN');
  });

  it('reads a completed refund as lowering the cap of a pending request', () => {
    const capped = refundFields([completed(), request()], { refunded: '50.00', openRefund: '25.25', refundable: '0.00', minApproval: '0.01' });
    expect(projectStaffOrderDetail(order(capped))?.payment).toMatchObject({ refunded: '50.00', openRefund: '25.25' });
    expect(projectStaffOrderDetail(order({ ...capped, openRefund: '75.25' })), 'the request is not capped').toBeUndefined();
  });

  const pendingFields = (over: Record<string, unknown> = {}, entry: Record<string, unknown> = {}) =>
    refundFields([request(entry)], { openRefund: '75.25', refundable: '0.00', minApproval: '4.00', ...over });
  it.each([
    ['the old payment without the refund keys', () => order(refundFields([]), { refunded: undefined, openRefund: undefined })],
    ['an extra payment key', () => order(refundFields([]), { reference: 'x' })],
    ['a missing ownOrder', () => order(refundFields([], { ownOrder: undefined }))],
    ['a non-boolean ownOrder', () => order(refundFields([], { ownOrder: 'false' }))],
    ['refunds that is not a list', () => order(refundFields([], { refunds: null }))],
    ['bad money in refunded', () => order(refundFields([], { refunded: '0' }))],
    ['two open requests', () => order(refundFields([request(), request({ id: 'b1b1b1b1-2a0b-4a1e-8f55-0f5a1b7c9e03' })],
      { openRefund: '75.25', refundable: '0.00', minApproval: '4.00' }))],
    ['an open refund that is not the owed amount', () => order(pendingFields({ openRefund: '70.00' }))],
    ['a refundable that is not the rest', () => order(pendingFields({ refundable: '1.00' }))],
    ['a pending request without minApproval', () => order(pendingFields({ minApproval: null }))],
    ['minApproval with nothing pending', () => order(refundFields([], { minApproval: '0.01' }))],
    ['a floor above the cap', () => order(pendingFields({ minApproval: '80.00' }))],
    ['a floor that is neither one paisa nor the excess', () => order(pendingFields({ minApproval: '3.00' }))],
    ['an excess request with a floor above one paisa', () => order(pendingFields({}, { source: 'COLLECTION_EXCESS', customerReason: null }))],
    ['an approved entry without an amount', () => order(refundFields([approved({ approvedAmount: null })], { openRefund: '0.00', refundable: '75.25' }))],
    ['an approved entry without a reason', () => order(refundFields([approved({ decisionReason: null })], { openRefund: '20.00', refundable: '55.25' }))],
    ['a pending entry with a decision time', () => order(pendingFields({}, { decidedAt: '2026-12-10T11:00:00Z' }))],
    ['a pending entry with a decider', () => order(pendingFields({}, { decidedBy: 'mod.one' }))],
    ['a customer entry without a reason', () => order(pendingFields({}, { customerReason: null }))],
    ['an excess entry with a customer reason', () => order(refundFields([withdrawn({ customerReason: 'x' })]))],
    ['a withdrawn customer entry', () => order(refundFields([withdrawn({ source: 'CUSTOMER', customerReason: 'x' })]))],
    ['a rejected entry with an amount', () => order(refundFields([rejected({ approvedAmount: '1.00' })]))],
    ['a zero requested amount', () => order(refundFields([rejected({ requestedAmount: '0.00' })]))],
    ['an unreadable id', () => order(refundFields([rejected({ id: 'x' })]))],
    ['an unknown state', () => order(refundFields([rejected({ state: 'PAID' })]))],
    ['an entry with an extra key', () => order(refundFields([rejected({ requester: 'sana' })]))],
    ['a 501-unit reason', () => order(refundFields([rejected({ customerReason: 'n'.repeat(501) })]))],
    ['a reason with a tab', () => order(refundFields([rejected({ decisionReason: 'a\tb' })]))],
    ['an over-long decider', () => order(refundFields([rejected({ decidedBy: 'a'.repeat(51) })]))],
    ['an entry without the refund key', () => order(refundFields([rejected({ refund: undefined })]))],
    ['a refund record on an approved entry', () => order(refundFields([approved({ refund: record() })],
      { openRefund: '20.00', refundable: '55.25', minApproval: '4.00' }))],
    ['a completed entry without a record', () => order(refundFields([completed({ refund: null })], { refunded: '50.00', refundable: '25.25' }))],
    ['a record with an extra key', () => order(refundFields([completed({}, { actor: 'x' })], { refunded: '50.00', refundable: '25.25' }))],
    ['a record above its approval', () => order(refundFields([completed({}, { amount: '50.01' })], { refunded: '50.01', refundable: '25.24' }))],
    ['a record of zero', () => order(refundFields([completed({}, { amount: '0.00' })], { refunded: '0.00' }))],
    ['a refunded that is not the sum of the records', () => order(refundFields([completed()], { refunded: '40.00', refundable: '35.25' }))],
    ['a refunded above collected', () => order(refundFields([completed({ approvedAmount: '80.00' }, { amount: '80.00' })],
      { refunded: '80.00', refundable: '0.00' }))],
    ['a refunded with no completed entry', () => order(refundFields([], { refunded: '50.00', refundable: '25.25' }))],
    ['an impossible refundedOn', () => order(refundFields([completed({}, { refundedOn: '2026-02-30' })], { refunded: '50.00', refundable: '25.25' }))],
    ['a refundedOn in month 13', () => order(refundFields([completed({}, { refundedOn: '2026-13-01' })], { refunded: '50.00', refundable: '25.25' }))],
    ['a refundedOn on day 00', () => order(refundFields([completed({}, { refundedOn: '2026-12-00' })], { refunded: '50.00', refundable: '25.25' }))],
    ['a refundedOn after the day it was recorded', () => order(refundFields([completed({}, { refundedOn: '2026-12-12' })],
      { refunded: '50.00', refundable: '25.25' }))],
    ['a blank reference', () => order(refundFields([completed({}, { reference: '  ' })], { refunded: '50.00', refundable: '25.25' }))],
    ['a reference with a control character', () => order(refundFields([completed({}, { reference: 'a\u0007b' })],
      { refunded: '50.00', refundable: '25.25' }))],
    ['a 101-unit reference', () => order(refundFields([completed({}, { reference: 'r'.repeat(101) })], { refunded: '50.00', refundable: '25.25' }))],
    ['a record note with a tab', () => order(refundFields([completed({}, { note: 'a\tb' })], { refunded: '50.00', refundable: '25.25' }))],
    ['a record time that is not an instant', () => order(refundFields([completed({}, { recordedAt: 'today' })],
      { refunded: '50.00', refundable: '25.25' }))],
    ['an approved floor that is not the rule', () => order(refundFields([approved()], { openRefund: '20.00', refundable: '55.25', minApproval: '0.01' }))],
    ['an approved entry without minApproval', () => order(refundFields([approved()], { openRefund: '20.00', refundable: '55.25', minApproval: null }))],
    ['minApproval with only a completed entry', () => order(refundFields([completed()],
      { refunded: '50.00', refundable: '25.25', minApproval: '0.01' }))],
  ])('refuses a detail with %s', (_, build) => {
    expect(projectStaffOrderDetail(build())).toBeUndefined();
  });

  it('accepts a null decider (a deleted user) and 500-unit reasons', () => {
    const fields = refundFields([rejected({ decidedBy: null, customerReason: 'n'.repeat(500), decisionReason: 'r'.repeat(500) })]);
    expect(projectStaffOrderDetail(order(fields))?.payment.refunds[0]).toMatchObject({ decidedBy: null });
  });

  it('reads a completed refund with its evidence, a null recorder and a note, and lowers the approved floor by what was returned (D12)', () => {
    const done = completed({}, { recordedBy: null, note: 'Customer kept the rest.' });
    const open = approved({ id: 'd3d3d3d3-2a0b-4a1e-8f55-0f5a1b7c9e05' });
    const fields = refundFields([done, open], { refunded: '50.00', openRefund: '20.00', refundable: '5.25', minApproval: '0.01' });
    const read = projectStaffOrderDetail(order(fields))?.payment;
    expect(read?.refunds[0]).toMatchObject({ state: 'COMPLETED', refund: { amount: '50.00', recordedBy: null, note: 'Customer kept the rest.' } });
    expect(Object.keys(read?.refunds[0].refund ?? {})).toEqual(['amount', 'refundedOn', 'reference', 'note', 'recordedBy', 'recordedAt']);
    expect(read?.minApproval, 'the 4.00 excess was returned by the 50.00 refund').toBe('0.01');
    expect(projectStaffOrderDetail(order(refundFields([done], { refunded: '50.00', refundable: '25.25' })))?.payment.minApproval).toBeNull();
  });

  it('judges a typed record amount against the floor, the approval and the note', () => {
    expect([['20.00', ''], ['20', ' '], ['4.00', 'Kept the rest.'], ['4.00', ''], ['4.00', '  \t'], ['3.99', 'x'], ['20.01', 'x'], ['', 'x'], ['abc', 'x']]
      .map(([amount, note]) => refundRecordProblem(amount, '4.00', '20.00', note)))
      .toEqual([null, null, null, 'noteRequired', 'noteRequired', 'belowFloor', 'aboveCap', 'invalid', 'invalid']);
  });

  it.each([
    ['Cash receipt 0142', null], ['x', null], ['r'.repeat(100), null], ['  padded  ', null], ['', 'required'], [' \t ', 'required'],
    ['r'.repeat(101), 'tooLong'], ['a\u0007b', 'control'], ['a\nb', 'control'], ['a\u007Fb', 'control'], ['a\u0085b', 'control'],
    ['a\uD800b', 'control'], ['\uD83D\uDE00', null], ['\uD83D', 'control'], ['\u2003a\u2003', null], ['a\u2028b', 'control'], ['a\u2029b', 'control'],
  ])('reads the reference %j as %j', (text, problem) => {
    expect(referenceProblem(text)).toBe(problem);
  });

  it('judges the reference length after stripping, in UTF-16 units', () => {
    expect(referenceProblem(` ${'r'.repeat(100)} `)).toBeNull();
    expect(referenceProblem('\uD83D\uDE00'.repeat(50))).toBeNull();
    expect(referenceProblem('\uD83D\uDE00'.repeat(51))).toBe('tooLong');
  });

  it('judges a typed approval amount against the floor and the cap', () => {
    expect([['75.25'], ['4.00'], ['4'], ['3.99'], ['75.26'], ['0'], ['abc'], ['1.234'], ['']]
      .map(([amount]) => refundAmountProblem(amount, '4.00', '75.25')))
      .toEqual([null, null, null, 'belowFloor', 'aboveCap', 'invalid', 'invalid', 'invalid', 'invalid']);
  });

  it('reads Refunds as ?refund=PENDING for any status, with the page kept', async () => {
    const client = session({ '/api/staff/orders': () => Response.json(page([item, { ...staffOrderItem(staffOrderBody(2)), status: 'DELIVERED' }], { page: 2, totalItems: 42 })) });
    await expect(loadStaffOrderPage(client, 'REFUNDS', 2)).resolves.toMatchObject({ items: [item, { status: 'DELIVERED' }] });
    expect(client.urls()).toEqual(['/api/staff/orders?refund=PENDING&page=2']);
  });

  it('posts the approve and reject bodies with exactly their keys, reads the detail and never retries a refusal', async () => {
    const body = order();
    const client = session({ [`/api/staff/orders/${body.id}/refund/review`]: () => Response.json(body) });
    await reviewRefund(client, body.id, 7, { outcome: 'APPROVE', amount: '20.00', reason: 'Damage confirmed.' });
    await reviewRefund(client, body.id, 8, { outcome: 'REJECT', reason: 'Seal intact.' });
    const [first, second] = await Promise.all(client.api.requests.map((sent) => sent.text()));
    expect(first).toBe('{"version":7,"outcome":"APPROVE","amount":"20.00","reason":"Damage confirmed."}');
    expect(second).toBe('{"version":8,"outcome":"REJECT","reason":"Seal intact."}');
    expect(client.api.requests.every((sent) => sent.method === 'POST')).toBe(true);
    const stale = session({ [`/api/staff/orders/${body.id}/refund/review`]: () => apiErrorResponse(409, 'STALE_UPDATE') });
    await expect(reviewRefund(stale, body.id, 7, { outcome: 'REJECT', reason: 'x' })).rejects.toMatchObject({ code: 'STALE_UPDATE', status: 409 });
    expect(stale.api.requests).toHaveLength(1);
  });

  it('reads Refunds to send as ?refund=APPROVED, with the page kept', async () => {
    const client = session({ '/api/staff/orders': () => Response.json(page([item], { page: 1, totalItems: 21 })) });
    await expect(loadStaffOrderPage(client, 'REFUNDS_TO_SEND', 1)).resolves.toMatchObject({ items: [item], page: 1 });
    expect(client.urls()).toEqual(['/api/staff/orders?refund=APPROVED&page=1']);
  });

  it('trusts the server for the Refunds to send tab and keeps the others as they were', async () => {
    const delivered = { ...item, status: 'DELIVERED' };
    const client = session({ '/api/staff/orders': () => Response.json(page([delivered])) });
    await expect(loadStaffOrderPage(client, 'REFUNDS_TO_SEND', 0)).resolves.toMatchObject({ items: [delivered] });
    await expect(loadStaffOrderPage(client, 'PLACED', 0)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('posts the record body with exactly its five keys, reads the detail and never retries a refusal', async () => {
    const body = order();
    const path = `/api/staff/orders/${body.id}/refund/record`;
    const client = session({ [path]: () => Response.json(body) });
    await expect(recordRefund(client, body.id, 8, { amount: '20.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142', note: null }))
      .resolves.toEqual(body);
    await recordRefund(client, body.id, 9, { amount: '4.00', refundedOn: '2026-12-12', reference: 'R-1', note: 'Kept the rest.' });
    const [first, second] = client.api.requests;
    expect(first.method).toBe('POST');
    expect(first.headers.get('Content-Type')).toBe('application/json');
    expect(new URL(first.url).pathname).toBe(path);
    await expect(first.text()).resolves
      .toBe('{"version":8,"amount":"20.00","refundedOn":"2026-12-13","reference":"Cash receipt 0142","note":null}');
    await expect(second.text()).resolves
      .toBe('{"version":9,"amount":"4.00","refundedOn":"2026-12-12","reference":"R-1","note":"Kept the rest."}');
    for (const [status, code] of [[409, 'STALE_UPDATE'], [404, 'NOT_FOUND'], [400, 'INVALID_REQUEST'], [403, 'ACCESS_DENIED']] as const) {
      const refused = session({ [path]: () => apiErrorResponse(status, code) });
      await expect(recordRefund(refused, body.id, 8, { amount: '20.00', refundedOn: '2026-12-13', reference: 'x', note: null }))
        .rejects.toMatchObject({ code, status });
      expect(refused.api.requests).toHaveLength(1);
    }
  });

  it('refuses a record answer for another Order or with an unreadable payment', async () => {
    const body = order();
    const path = `/api/staff/orders/${body.id}/refund/record`;
    const record = { amount: '20.00', refundedOn: '2026-12-13', reference: 'x', note: null };
    const other = session({ [path]: () => Response.json({ ...body, id: '00000000-0000-4000-8000-000000000001' }) });
    await expect(recordRefund(other, body.id, 8, record)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    const bad = session({ [path]: () => Response.json(order(refundFields([completed()], { refunded: '10.00' }))) });
    await expect(recordRefund(bad, body.id, 8, record)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('refuses a review answer for another Order or with an unreadable payment', async () => {
    const body = order();
    const other = session({ [`/api/staff/orders/${body.id}/refund/review`]: () => Response.json({ ...body, id: '00000000-0000-4000-8000-000000000001' }) });
    await expect(reviewRefund(other, body.id, 7, { outcome: 'REJECT', reason: 'x' })).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    const bad = session({ [`/api/staff/orders/${body.id}/refund/review`]: () => Response.json(order(refundFields([], { ownOrder: null }))) });
    await expect(reviewRefund(bad, body.id, 7, { outcome: 'REJECT', reason: 'x' })).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});

describe('Cancellation request client (Ticket 43 U-F1)', () => {
  const open = requestContract.staffDetailOpen;
  const request = open.cancellationRequest;
  const withRequest = (over: Record<string, unknown>, status = open.status) => ({ ...open, status, cancellationRequest: { ...request, ...over } });
  const openPath = `/api/staff/orders/${open.id}`;

  it('reads the request with exactly its keys, and null while there is none', () => {
    expect(Object.keys(projectStaffOrderDetail(open)!.cancellationRequest!)).toEqual(['reason', 'note', 'at', 'actor', 'outcome', 'notes']);
    expect(Object.keys(projectStaffOrderDetail(open)!.cancellationRequest!.notes[0])).toEqual(['note', 'at', 'actor']);
    expect(projectStaffOrderDetail({ ...detail })?.cancellationRequest).toBeNull();
    expect(projectStaffOrderDetail(without(detail, 'cancellationRequest'))).toBeUndefined();
  });

  it('accepts a former actor, and a request on Out, Failed, Delivered and Returned Orders', () => {
    expect(projectStaffOrderDetail(withRequest({ actor: null, notes: [{ ...request.notes[0], actor: null }] }))?.cancellationRequest?.actor).toBeNull();
    expect(projectStaffOrderDetail(withRequest({}, 'FAILED_DELIVERY'))?.cancellationRequest?.outcome).toBeNull();
    expect(projectStaffOrderDetail(withRequest({ outcome: 'DELIVERED' }, 'DELIVERED'))).toBeDefined();
    expect(projectStaffOrderDetail(withRequest({ outcome: 'RETURNED' }, 'RETURNED'))).toBeDefined();
  });

  it.each([
    ['an extra key', withRequest({ extra: 1 })],
    ['a missing key', { ...open, cancellationRequest: without(request, 'notes') }],
    ['an unknown reason', withRequest({ reason: 'OTHER' })],
    ['a blank note', withRequest({ note: '  ' })],
    ['a control character in the note', withRequest({ note: 'a\tb' })],
    ['a 501-character note', withRequest({ note: 'x'.repeat(501) })],
    ['a bad time', withRequest({ at: 'yesterday' })],
    ['a 51-character actor', withRequest({ actor: 'a'.repeat(51) })],
    ['an extra note key', withRequest({ notes: [{ ...request.notes[0], reason: 'x' }] })],
    ['a bad note time', withRequest({ notes: [{ ...request.notes[0], at: 'yesterday' }] })],
    ['a blank coordination note', withRequest({ notes: [{ ...request.notes[0], note: ' ' }] })],
    ['21 coordination notes', withRequest({ notes: Array.from({ length: 21 }, () => request.notes[0]) })],
    ['an outcome on an Out Order', withRequest({ outcome: 'DELIVERED' })],
    ['no outcome on a Delivered Order', withRequest({ outcome: null }, 'DELIVERED')],
    ['a Returned outcome on a Delivered Order', withRequest({ outcome: 'RETURNED' }, 'DELIVERED')],
    ['a Delivered outcome on a Returned Order', withRequest({ outcome: 'DELIVERED' }, 'RETURNED')],
    ['a request on a Placed Order', { ...detail, cancellationRequest: request }],
    ['a request on a Cancelled Order', { ...detail, status: 'CANCELLED', cancellationRequest: request }],
  ])('refuses a detail with %s', (_, body) => {
    expect(projectStaffOrderDetail(body)).toBeUndefined();
  });

  it('keeps 20 coordination notes and flags only Out or Failed queue items', () => {
    expect(projectStaffOrderDetail(withRequest({ notes: Array.from({ length: 20 }, () => request.notes[0]) }))?.cancellationRequest?.notes)
      .toHaveLength(20);
    expect(projectStaffOrderPage(page([requestContract.queueItemOpen]))?.items[0].cancellationRequested).toBe(true);
    expect(projectStaffOrderPage(page([{ ...requestContract.queueItemOpen, status: 'FAILED_DELIVERY' }]))?.items[0].cancellationRequested).toBe(true);
    expect(projectStaffOrderPage(page([item]))?.items[0].cancellationRequested).toBe(false);
  });

  it.each([
    ['a missing flag', without(requestContract.queueItemOpen, 'cancellationRequested')],
    ['a non-boolean flag', { ...requestContract.queueItemOpen, cancellationRequested: 'true' }],
    ['a flag on a Delivered Order', { ...requestContract.queueItemClosed, cancellationRequested: true }],
    ['a flag on a Placed Order', { ...item, cancellationRequested: true }],
  ])('refuses a queue item with %s', (_, body) => {
    expect(projectStaffOrderPage(page([body]))).toBeUndefined();
  });

  it('sends only { version, reason, note } and { version, note }, reading the detail each answers', async () => {
    const client = session({ [`${openPath}/cancellation-request`]: () => Response.json(open),
      [`${openPath}/cancellation-request/notes`]: () => Response.json(open) });
    expect((await recordCancellationRequest(client, open.id, 9, 'STORE_CAUSED', 'Stock recalled')).cancellationRequest?.reason).toBe('CUSTOMER_REQUEST');
    await addCoordinationNote(client, open.id, 10, 'Called the rider');
    const sent = await Promise.all(client.api.requests.filter((one) => one.method === 'POST').map(async (one) =>
      [new URL(one.url).pathname, one.headers.get('Content-Type'), await one.text()]));
    expect(sent).toEqual([
      [`${openPath}/cancellation-request`, 'application/json', '{"version":9,"reason":"STORE_CAUSED","note":"Stock recalled"}'],
      [`${openPath}/cancellation-request/notes`, 'application/json', '{"version":10,"note":"Called the rider"}'],
    ]);
  });

  it('never retries a refusal and reads no detail from an invalid answer', async () => {
    const refused = session({ [`${openPath}/cancellation-request`]: () => apiErrorResponse(409, 'STALE_UPDATE'),
      [`${openPath}/cancellation-request/notes`]: () => Response.json({ ...open, extra: 1 }) });
    await expect(recordCancellationRequest(refused, open.id, 9, 'STORE_CAUSED', 'Stock recalled')).rejects.toMatchObject({ code: 'STALE_UPDATE', status: 409 });
    await expect(addCoordinationNote(refused, open.id, 10, 'Called')).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    expect(refused.api.requests.filter((one) => one.method === 'POST')).toHaveLength(2);
  });

  it('adds no timeline entry for a request: the timeline is the status history only', () => {
    const entries = staffOrderTimeline(projectStaffOrderDetail(open)!);
    expect(entries.map((entry) => entry.kind)).toEqual(open.history.map(() => 'status'));
  });
});

describe('Staff Order drill-down parameter (Ticket 48 U-F4, D16)', () => {
  const filters: StaffOrderFilter[] = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY', 'REVIEW', 'CASH_TO_RECORD',
    'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES', 'ALL'];

  it.each(filters)('returns %s for exactly that upper-case name', (filter) => {
    expect(staffOrderFilterParam(filter)).toBe(filter);
  });

  it.each([
    ['no parameter', undefined],
    ['an empty value', ''],
    ['an unknown name', 'OUT_FOR_DELIVERY'],
    ['a lower-case name', 'refunds'],
    ['a mixed-case name', 'Review'],
    ['a name with a space', ' REVIEW'],
    ['a name with a suffix', 'REVIEW,ALL'],
    ['a repeated parameter', ['REVIEW', 'ALL']],
    ['a repeated parameter of one valid name', ['REVIEW']],
    ['an empty list', []],
  ])('falls back to Placed for %s', (_, value) => {
    expect(staffOrderFilterParam(value as string | string[] | undefined)).toBe('PLACED');
  });
});
