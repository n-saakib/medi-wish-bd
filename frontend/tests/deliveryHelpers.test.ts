import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalogFingerprint, expectOutcomeItem, forbiddenCustomerOutcomeKeys, isDeliveredRequest, isFailedRequest,
  isRetryRequest, isReturnedRequest, isStaffFailedRequest, outcomeKeysIn, outcomeKinds,
} from './browser/deliveryOutcomeSupport';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  collectionTotal, expectRecordRequestBody, isCollectionCommand, isCollectionRequest, isVoidRequest,
} from './browser/codCollectionSupport';
import {
  cashPattern, deliveryItemKeys, deliveryItemStatuses, expectDeliveryItem, expectDeliveryPage, expectDeliveryPeople,
  expectDeliveryQuery, isAssignmentRequest, isDeliveryApiRequest, isDeliveryOrdersRequest, isDeliveryPeopleRequest,
  isPickupRequest, isReadyRequest,
} from './browser/dispatchSupport';
import {
  expectNoReviewLeak, expectRejectedOrder, expectReviewBlock, isApproveRequest, isRejectRequest, isReviewQueueRequest,
  moneyFingerprint,
} from './browser/manualReviewSupport';
import { isConfirmRequest, isQueueRequest, isStaffDetailRequest, type StaffOrderDetail } from './browser/staffOrdersSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// Unit tests of the delivery browser helpers (dispatch, delivery outcome, cash collection, manual review): a key check
// that let a leak through, a matcher that also took a neighbouring route or SQL that read the wrong Order would let a
// real defect pass the specs. Each helper has its own top-level describe, so it can be deleted together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const idB = '7a1e2f3c-4d5b-4c6a-8e9f-0a1b2c3d4e5f';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('dispatchSupport', () => {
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

  describe('contract', () => {
    it('matches the cash row with or without a space and thousands separators, and refuses a non-money amount', () => {
      expect(cashPattern('1234.50').test('Cash to collect ৳1,234.50')).toBe(true);
      expect(cashPattern('1234.50').test('Cash to collect ৳ 1234.50')).toBe(true);
      expect(cashPattern('1234.50').test('Cash to collect ৳1,234.05')).toBe(false);
      expect(() => cashPattern('12.5')).toThrow('needs a money string');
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

      // Ticket 43: a boolean flag right after previousAttempt, raised only by an Out item.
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
  });
});

describe('deliveryOutcomeSupport', () => {
  const item = (overrides: Record<string, unknown> = {}) => ({
    id: idA, trackingNumber: tracking, version: 5, status: 'DELIVERED', pickupAllowed: false,
    recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4', city: 'Dhaka',
    lines: [{ name: 'Napa', saleUnit: 'Strip', quantity: 2 }], cashToCollect: '42.25', previousAttempt: null, cancellationRequested: false, ...overrides,
  });

  describe('contract', () => {
    it('forbids the note, the previous attempt and the assignee in a customer answer', () => {
      for (const key of ['note', 'previousAttempt', 'deliveryPerson', 'assignments', 'actor', 'history']) {
        expect(forbiddenCustomerOutcomeKeys).toContain(key);
      }
      expect(outcomeKeysIn(JSON.stringify({ status: 'DELIVERED', lines: [{ name: 'Napa' }] }))).toEqual([]);
      expect(outcomeKeysIn(JSON.stringify({ lines: [{ note: 'x' }], history: [{ actor: 'a' }] }))).toEqual(['actor', 'history', 'note']);
      expect(outcomeKeysIn('')).toEqual([]);
      expect(() => outcomeKeysIn('not json')).toThrow('the answer is not JSON');
    });
  });

  describe('checks', () => {
    it('expectOutcomeItem accepts a Delivered and a Failed answer and refuses a status, a pickup or a leak out of place', () => {
      expect(expectOutcomeItem(item(), { status: 'DELIVERED', id: idA, version: 5, previousAttempt: null }).status).toBe('DELIVERED');
      const failed = item({ status: 'FAILED_DELIVERY', previousAttempt: { at: '2026-12-10T08:15:00.000001Z', note: 'Nobody home' } });
      expect(expectOutcomeItem(failed, { status: 'FAILED_DELIVERY', previousAttempt: { note: 'Nobody home' } }).status)
        .toBe('FAILED_DELIVERY');
      expect(() => expectOutcomeItem(failed, { status: 'DELIVERED' })).toThrow();
      expect(() => expectOutcomeItem(item(), { status: 'DELIVERED', previousAttempt: { note: 'Nobody home' } })).toThrow();
      expect(() => expectOutcomeItem(item({ status: 'READY_FOR_DELIVERY', pickupAllowed: true }), { status: 'DELIVERED' })).toThrow();
      expect(() => expectOutcomeItem(item({ pickupAllowed: true }), { status: 'DELIVERED' })).toThrow();
      expect(() => expectOutcomeItem(item({ deliveryPerson: 'aa.dp.1' }), { status: 'DELIVERED' })).toThrow();
      expect(() => expectOutcomeItem(item({ previousAttempt: { at: 'yesterday', note: 'x' } }), { status: 'DELIVERED' })).toThrow();
    });
  });

  describe('SQL readers', () => {
    it('reads the catalog fingerprint: the Order\'s Product rows and the stock-like table counts', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('').mockReturnValueOnce('[{"id":"p1","version":3}]');
      expect(catalogFingerprint(tracking)).toEqual({ products: [{ id: 'p1', version: 3 }], stockTables: {} });
      expect(sqlOf(0)).toContain('(stock|inventory|reservation)');
      expect(sqlOf(1)).toContain(`${schema}.products p`);
      expect(sqlOf(1)).toContain(`${schema}.order_lines l`);
      vi.mocked(execFileSync).mockReset();
      vi.mocked(execFileSync).mockReturnValueOnce('stock_levels\nstock_moves').mockReturnValueOnce('{"stock_levels":2,"stock_moves":0}')
        .mockReturnValueOnce('[]');
      expect(catalogFingerprint(tracking).stockTables).toEqual({ stock_levels: 2, stock_moves: 0 });
      expect(sqlOf(1)).toContain(`SELECT 'stock_levels' AS t, (SELECT count(*) FROM ${schema}.stock_levels)`);

      // A table name that is not a plain identifier never reaches SQL.
      vi.mocked(execFileSync).mockReturnValueOnce('stock; DROP TABLE x');
      expect(() => catalogFingerprint(tracking)).toThrow('Unexpected table name');
    });
  });

  describe('request matchers and waiters', () => {
    const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

    it('tells the five outcome commands apart, and the delivery failed route from the staff one', () => {
      expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/delivered`), 'POST')).toBe(true);
      expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/delivered`), 'GET')).toBe(false);
      expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/pickup`), 'POST')).toBe(false);
      expect(isDeliveredRequest(at(`/api/delivery/orders/${idA}/delivered`, 'http://example.test'), 'POST')).toBe(false);
      expect(isFailedRequest(at(`/api/delivery/orders/${idA}/failed`), 'POST')).toBe(true);
      expect(isFailedRequest(at(`/api/staff/orders/${idA}/failed`), 'POST')).toBe(false);
      expect(isStaffFailedRequest(at(`/api/staff/orders/${idA}/failed`), 'POST')).toBe(true);
      expect(isStaffFailedRequest(at(`/api/delivery/orders/${idA}/failed`), 'POST')).toBe(false);
      expect(isRetryRequest(at(`/api/staff/orders/${idA}/retry`), 'POST')).toBe(true);
      expect(isRetryRequest(at(`/api/staff/orders/${idA}/returned`), 'POST')).toBe(false);
      expect(isReturnedRequest(at(`/api/staff/orders/${idA}/returned`), 'POST')).toBe(true);
      expect(isReturnedRequest(at(`/api/staff/orders/${idA}/retry`), 'POST')).toBe(false);
      expect(outcomeKinds.map(([kind]) => kind)).toEqual(['delivered', 'failed', 'retry', 'returned', 'staffFailed']);
    });
  });
});

describe('codCollectionSupport', () => {
  describe('request bodies', () => {
    it('accepts a browser record body of exactly four keys and refuses any other shape', () => {
      const good = { version: 5, amount: '316.50', collectedAt: '2026-12-10T10:05:00Z', note: null };
      expect(expectRecordRequestBody(JSON.stringify(good)).amount).toBe('316.50');
      expect(expectRecordRequestBody(JSON.stringify({ ...good, amount: '316', note: 'n' })).note).toBe('n');
      for (const [what, body] of [
        ['a missing note key', { version: 5, amount: '316', collectedAt: good.collectedAt }],
        ['an extra key', { ...good, actor: 'x' }],
        ['a numeric amount', { ...good, amount: 316 }],
        ['a zero amount', { ...good, amount: '0.00' }],
        ['three decimals', { ...good, amount: '1.234' }],
        ['a leading zero', { ...good, amount: '0316' }],
        ['an offset time', { ...good, collectedAt: '2026-12-10T16:05:00+06:00' }],
        ['a time with seconds', { ...good, collectedAt: '2026-12-10T10:05:30Z' }],
        ['a fractional time', { ...good, collectedAt: '2026-12-10T10:05:00.000Z' }],
        ['a numeric note', { ...good, note: 5 }],
        ['a fractional version', { ...good, version: 1.5 }],
      ] as [string, unknown][]) {
        expect(() => expectRecordRequestBody(JSON.stringify(body)), what).toThrow();
      }
      expect(() => expectRecordRequestBody(null)).toThrow();
    });
  });

  describe('SQL readers', () => {
    it('counts the active collections of the schema or of one Order', () => {
      vi.mocked(execFileSync).mockReturnValueOnce('{"rows": 2, "sum": "632.00"}').mockReturnValueOnce('{"rows": 0, "sum": "0"}');
      expect(collectionTotal()).toEqual({ rows: 2, sum: '632.00' });
      expect(sqlOf(0)).toContain('c.voided_at IS NULL');
      expect(sqlOf(0)).not.toContain('tracking_number');
      expect(collectionTotal(tracking)).toEqual({ rows: 0, sum: '0.00' });
      expect(sqlOf(1)).toContain(`tracking_number = '${tracking}'`);
    });
  });

  describe('request matchers', () => {
    const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

    it('tells the record command from the void command, which shares its prefix', () => {
      expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(true);
      expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection/void`), 'POST')).toBe(false);
      expect(isVoidRequest(at(`/api/staff/orders/${idA}/collection/void`), 'POST')).toBe(true);
      expect(isVoidRequest(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(false);
      expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection`), 'GET')).toBe(false);
      expect(isCollectionRequest(at(`/api/staff/orders/${idA}/collection`, 'http://example.test'), 'POST')).toBe(false);
      expect(isCollectionRequest(at(`/api/staff/orders/${idA}/confirm`), 'POST')).toBe(false);
      expect(isCollectionRequest(at('/api/staff/orders?collection=DUE&page=0'), 'GET')).toBe(false);
      expect(isCollectionCommand(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(true);
      expect(isCollectionCommand(at(`/api/staff/orders/${idA}/collection/void`), 'POST')).toBe(true);
      expect(isCollectionCommand(at(`/api/staff/orders/${idA}`), 'GET')).toBe(false);
    });
  });
});

describe('manualReviewSupport', () => {
  const approval = { decision: 'APPROVED', contentsRevision: 1, at: '2026-12-08T05:00:00Z', actor: 'moderator.m', reason: null };
  const rejection = {
    decision: 'REJECTED', contentsRevision: 1, at: '2026-12-08T05:20:00Z', actor: 'admin.a', reason: 'Out of stock locally.',
  };
  const base = {
    id: idA, trackingNumber: tracking, version: 1, orderType: 'GUEST', status: 'PLACED', review: 'APPROVED',
    payment: { method: 'COD', state: 'NOT_COLLECTED' }, placedAt: '2026-12-08T04:42:10Z',
    lines: [{ name: 'Napa', genericName: 'Paracetamol', saleUnit: 'Strip', quantity: 1, unitPrice: '25.00',
      lineTotal: '25.00', requiresReview: true }],
    summary: { items: '25.00', saving: '0.00', deliveryFee: '17.25', total: '42.25' },
    delivery: { recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4', city: 'Dhaka' },
    guestAccess: { credentialVersion: 1 },
    history: [{ status: 'PLACED', at: '2026-12-08T04:42:10Z', actor: null }],
    reviews: [approval],
  };
  const detail = (overrides: Record<string, unknown> = {}) =>
    ({ ...structuredClone(base), ...overrides }) as unknown as StaffOrderDetail;
  const rejected = () => detail({ status: 'CANCELLED', review: 'REJECTED', reviews: [rejection],
    history: [base.history[0], { status: 'CANCELLED', at: rejection.at, actor: rejection.actor }] });

  describe('checks', () => {
    it('expectReviewBlock compares the state, the decisions in order, the actor and the reason', () => {
      expect(expectReviewBlock(detail(), { review: 'APPROVED', decisions: [
        { decision: 'APPROVED', contentsRevision: 1, actor: 'moderator.m', reason: null },
      ] })).toHaveLength(1);
      expect(() => expectReviewBlock(detail(), { review: 'PENDING', decisions: [] })).toThrow();
      expect(() => expectReviewBlock(detail(), { review: 'APPROVED', decisions: [{ decision: 'APPROVED', contentsRevision: 2 }] }))
        .toThrow();
      expect(() => expectReviewBlock(detail(), { review: 'APPROVED',
        decisions: [{ decision: 'APPROVED', contentsRevision: 1, actor: 'admin.a' }] })).toThrow();
      const two = detail({ reviews: [approval, { ...approval, contentsRevision: 2, at: '2026-12-08T06:00:00Z' }] });
      expect(() => expectReviewBlock(two, { review: 'APPROVED', decisions: [
        { decision: 'APPROVED', contentsRevision: 2 }, { decision: 'APPROVED', contentsRevision: 1 },
      ] }), 'order matters').toThrow();
      expect(() => expectReviewBlock(rejected(), { review: 'REJECTED',
        decisions: [{ decision: 'REJECTED', contentsRevision: 1, reason: 'Other.' }] })).toThrow();
    });

    it('expectRejectedOrder needs CANCELLED, REJECTED, a last rejection and the earlier lines, totals and delivery', () => {
      const before = detail({ review: 'PENDING', reviews: [] });
      expect(() => expectRejectedOrder(rejected(), before)).not.toThrow();
      expect(() => expectRejectedOrder(detail())).toThrow();
      expect(() => expectRejectedOrder(rejected(), detail({ summary: { ...base.summary, total: '1.00' } }))).toThrow();
      expect(() => expectRejectedOrder(rejected(), detail({ delivery: { ...base.delivery, city: 'Khulna' } }))).toThrow();
      expect(() => expectRejectedOrder({ ...rejected(), reviews: [rejection, approval] } as StaffOrderDetail)).toThrow();
    });

    it('expectNoReviewLeak finds a nested review key, the reason or "not approved" in any case', () => {
      const clean = JSON.stringify({ trackingNumber: tracking, status: 'CANCELLED', lines: [{ name: 'Napa' }] });
      expect(() => expectNoReviewLeak(clean, ['Out of stock'], 'clean')).not.toThrow();
      expect(() => expectNoReviewLeak(JSON.stringify({ lines: [{ reason: 'x' }] }), [], 'nested')).toThrow();
      expect(() => expectNoReviewLeak(JSON.stringify({ status: 'CANCELLED', reviews: [] }), [], 'reviews')).toThrow();
      expect(() => expectNoReviewLeak(JSON.stringify({ note: 'OUT OF STOCK' }), ['Out of stock'], 'reason')).toThrow();
      expect(() => expectNoReviewLeak(JSON.stringify({ note: 'Not Approved' }), [], 'wording')).toThrow();
      for (const key of ['actor', 'genericName', 'email', 'guestBindingHash']) {
        expect(() => expectNoReviewLeak(JSON.stringify({ lines: [{ [key]: 'x' }] }), [], key), key).toThrow();
      }
    });
  });

  describe('SQL readers', () => {
    it('fingerprints the accepted snapshot and the money tables', () => {
      const stored = { trackingNumber: tracking, status: 'CANCELLED', originalTotal: '42.25', lines: [], outbox: 2 } as unknown as StoredOrder;
      vi.mocked(execFileSync).mockReturnValueOnce('payment_collections\nrefunds')
        .mockReturnValueOnce('{"payment_collections": 0, "refunds": 0}').mockReturnValueOnce(JSON.stringify([stored]));
      const print = moneyFingerprint(tracking);
      expect(print.moneyTables).toEqual({ payment_collections: 0, refunds: 0 });
      expect(print.accepted).not.toHaveProperty('status');
      expect(print.accepted).not.toHaveProperty('outbox');
      expect(sqlOf(0)).toContain("table_name ~ '(refund|collection|payment)'");
      vi.mocked(execFileSync).mockReset();
      vi.mocked(execFileSync).mockReturnValueOnce('').mockReturnValueOnce(JSON.stringify([stored]));
      expect(moneyFingerprint(tracking).moneyTables).toEqual({});
    });
  });

  describe('request matchers and waiters', () => {
    const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

    it('tells the approve, reject, Review queue, confirm and detail routes apart on the API origin', () => {
      expect(isApproveRequest(at(`/api/staff/orders/${idA}/approve`), 'POST')).toBe(true);
      expect(isApproveRequest(at(`/api/staff/orders/${idA}/approve`), 'GET')).toBe(false);
      expect(isApproveRequest(at(`/api/staff/orders/${idA}/reject`), 'POST')).toBe(false);
      expect(isApproveRequest(at(`/api/staff/orders/${idA}/approve`, 'http://example.test'), 'POST')).toBe(false);
      expect(isRejectRequest(at(`/api/staff/orders/${idA}/reject`), 'POST')).toBe(true);
      expect(isRejectRequest(at(`/api/staff/orders/${idA}/confirm`), 'POST')).toBe(false);
      expect(isReviewQueueRequest(at('/api/staff/orders?review=PENDING&page=0'), 'GET')).toBe(true);
      expect(isReviewQueueRequest(at('/api/staff/orders?status=PLACED&page=0'), 'GET')).toBe(false);
      expect(isReviewQueueRequest(at('/api/staff/orders?page=0'), 'GET')).toBe(false);
      expect(isQueueRequest(at('/api/staff/orders?review=PENDING&page=0'), 'GET')).toBe(true);
      expect(isConfirmRequest(at(`/api/staff/orders/${idA}/approve`), 'POST')).toBe(false);
      expect(isStaffDetailRequest(at(`/api/staff/orders/${idA}/reject`), 'GET')).toBe(false);
    });
  });
});
