import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { APIResponse, Page, Response } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import type { StoredOrder } from './browser/checkoutSupport';
import { forbiddenOrderKeys, revisedFigures } from './browser/orderHistorySupport';
import {
  acceptedSnapshot, assignmentEntryKeys, captureNames, deliveryPersonKeys, confirmResponseWhere, expectQueuePage, expectQueueQuery, expectStaffError,
  expectStaffJson, expectStaleAnswer, expectPayment, minorUnits, paymentKeyOrder, refundPaymentKeyOrder, collectionEntryKeyOrder,
  collectionEntryKeys,
  expectStaffOrderDetail, findInQueue, forbiddenStaffOrderKeys, historyEntryKeys, isConfirmRequest, isQueueRequest,
  isStaffDetailRequest, leadingText, newCaptures, orderEventCounts, orderVersion, paymentKeys, queueFilters, queueItemKeys,
  queuePageKeys, queueQuery, queueResponseWhere, queueStatusFilters, reviewDecisions, reviewEntryKeys, reviewStates,
  signInFor, staffDeliveryKeys, staffDetailKeys, staffDetailResponseWhere,
  staffLineKeys, staffOrderRoutes, staffOrdersApi, staffOrdersCopy, staffQueuePageSize, staffSummaryKeys, statusEvents,
  storedOrderOf,
} from './browser/staffOrdersSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 34 browser specs trust these helpers to tell an ordered, snapshot-true, profile-free staff projection
// from a leak or a drift: a sort check that compared `placedAt` strings, a key scan that missed a nested profile field,
// a detail check that ignored the version or the history, or a matcher that also took the confirm route would let a
// real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const idB = '9f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const tracking = 'MW-7K3Q-92XD';
const item = (overrides: Record<string, unknown> = {}) => ({
  id: idA, trackingNumber: tracking, placedAt: '2026-12-08T04:42:10.123456Z', orderType: 'GUEST', status: 'PLACED',
  cancellationRequested: false, review: 'PENDING', paymentMethod: 'COD', total: '67.25', ...overrides,
});
const queue = (items: unknown[], overrides: Record<string, unknown> = {}) => ({
  items, page: 0, size: 20, totalItems: items.length, ...overrides,
});

/** The plan §4.3 example detail, verbatim. */
const example = {
  id: idA, trackingNumber: tracking, version: 1, revision: 1, orderType: 'GUEST', status: 'CONFIRMED', review: 'PENDING',
  payment: {
    method: 'COD', state: 'NOT_COLLECTED', payable: '67.25', collected: '0.00', excess: '0.00', collections: [] as unknown[],
    refunded: '0.00', openRefund: '0.00', refundable: '0.00', minApproval: null as string | null, ownOrder: false, refunds: [] as unknown[],
  },
  placedAt: '2026-12-08T04:42:10.123456Z',
  lines: [{
    line: 1, name: 'Napa Extra 500 mg', genericName: 'Paracetamol + Caffeine', saleUnit: 'Strip of 10 tablets', quantity: 2,
    originalQuantity: 2, unitPrice: '25.00', lineTotal: '50.00', originalLineTotal: '50.00', requiresReview: true,
  }],
  summary: { items: '50.00', saving: '0.00', deliveryFee: '17.25', total: '67.25', originalTotal: '67.25' },
  delivery: { recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4, Road 2', city: 'Dhaka' },
  history: [
    { status: 'PLACED', at: '2026-12-08T04:42:10.123456Z', actor: null, note: null, byCustomer: false },
    { status: 'CONFIRMED', at: '2026-12-08T05:10:02.000001Z', actor: 'moderator.m', note: null, byCustomer: false },
  ],
  revisions: [] as unknown[],
  reviews: [] as unknown[],
  deliveryPerson: null as unknown,
  assignments: [] as unknown[],
  cancellationRequest: null as unknown,
  guestAccess: { credentialVersion: 1 },
};
const detail = (overrides: Record<string, unknown> = {}) => ({ ...structuredClone(example), ...overrides });

/** The database snapshot the example was read from. */
const stored: StoredOrder = {
  trackingNumber: tracking, status: 'CONFIRMED', paymentMethod: 'COD', customerUsername: null,
  guestBindingHash: 'binding', hasVerifier: true, argon2idVerifier: true, placementId: idB, hasFingerprint: true,
  recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4, Road 2', city: 'Dhaka',
  itemsTotal: '50.00', savingTotal: '0.00', deliveryFee: '17.25', originalTotal: '67.25', pricedOn: '2026-12-08',
  lines: [{
    lineNumber: 1, itemType: 'PRODUCT', itemId: idB, name: 'Napa Extra 500 mg', genericName: 'Paracetamol + Caffeine',
    saleUnit: 'Strip of 10 tablets', requireValidation: true, quantity: 2, sellingPrice: '25.00', mrp: null,
    unitPrice: '25.00', unitSaving: '0.00', discountId: null, discountTargetType: null, discountKind: null,
    discountValue: null, lineTotal: '50.00',
  }],
  outbox: 1,
};
const placedStored: StoredOrder = { ...stored, status: 'PLACED' };
const placedDetail = () => detail({ status: 'PLACED', version: 0, history: [example.history[0]] });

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
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe('contract', () => {
  it('keeps the key lists sorted and every projected key out of the forbidden list', () => {
    for (const keys of [queuePageKeys, queueItemKeys, staffDetailKeys, staffLineKeys, staffSummaryKeys, staffDeliveryKeys,
      paymentKeys, collectionEntryKeys, historyEntryKeys, reviewEntryKeys, assignmentEntryKeys]) {
      expect(keys).toEqual([...keys].sort());
      expect(keys.filter((key) => forbiddenStaffOrderKeys.includes(key))).toEqual([]);
    }
    // Ticket 40's `deliveryPerson` carries the one allowed staff `username` (D19).
    expect(deliveryPersonKeys).toEqual(['eligible', 'username']);
    expect(staffQueuePageSize).toBe(20);
  });

  it('forbids Ticket 33\'s internal keys except genericName, plus profile and guest credential keys', () => {
    expect(forbiddenStaffOrderKeys).not.toContain('genericName');
    for (const key of forbiddenOrderKeys.filter((name) => name !== 'genericName')) expect(forbiddenStaffOrderKeys).toContain(key);
    for (const key of ['email', 'addresses', 'dateOfBirth', 'customerUserId', 'guestBindingHash', 'guestPasswordVerifier']) {
      expect(forbiddenStaffOrderKeys).toContain(key);
    }
    expect(new Set(forbiddenStaffOrderKeys).size).toBe(forbiddenStaffOrderKeys.length);
  });

  it('names the API routes and pages by Order id and fills the copy templates', () => {
    expect(staffOrderRoutes.queue).toBe('/api/staff/orders');
    expect(staffOrderRoutes.detail(idA)).toBe(`/api/staff/orders/${idA}`);
    expect(staffOrderRoutes.confirm(idA)).toBe(`/api/staff/orders/${idA}/confirm`);
    expect(staffOrderRoutes.queuePage).toBe('/staff/orders');
    expect(staffOrderRoutes.detailPage(idA)).toBe(`/staff/orders/${idA}`);
    expect(staffOrdersCopy.showing(21, 40, 41)).toBe('Showing 21–40 of 41');
    expect(staffOrdersCopy.meta('8 Dec 2026, 10:42 am')).toBe('Placed 8 Dec 2026, 10:42 am · Cash on Delivery');
    expect(staffOrdersCopy.confirmedEntry('8 Dec 2026, 11:10 am', 'moderator.m'))
      .toBe('Confirmed · 8 Dec 2026, 11:10 am · moderator.m');
    expect(staffOrdersCopy.confirmationSubject(tracking)).toBe('Your Medi Wish order MW-7K3Q-92XD is confirmed');
    expect(staffOrdersCopy.confirmationSubject(tracking).startsWith(`Your Medi Wish order ${tracking}`)).toBe(true);
    expect(staffOrderRoutes.approve(idA)).toBe(`/api/staff/orders/${idA}/approve`);
    expect(staffOrderRoutes.reject(idA)).toBe(`/api/staff/orders/${idA}/reject`);
    expect(staffOrdersCopy.approvedEntry('8 Dec 2026, 11:10 am', 'moderator.m'))
      .toBe('Approved · 8 Dec 2026, 11:10 am · moderator.m');
    expect(staffOrdersCopy.rejectedEntry('8 Dec 2026, 11:10 am', 'moderator.m'))
      .toBe('Rejected · 8 Dec 2026, 11:10 am · moderator.m');
    expect(staffOrdersCopy.cancelledEntry('8 Dec 2026, 11:10 am', 'moderator.m'))
      .toBe('Cancelled · 8 Dec 2026, 11:10 am · moderator.m');
  });

  it('keeps Ticket 37\'s Review tab and states apart from the status filters', () => {
    expect(queueFilters).toEqual([
      'PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY', 'REVIEW', 'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES', 'ALL',
    ]);
    expect(queueStatusFilters).toEqual(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY']);
    expect(reviewStates).toEqual(['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED']);
    expect(reviewDecisions).toEqual(['APPROVED', 'REJECTED']);
    expect(Object.keys(staffOrdersCopy.tabs)).toEqual([
      'PLACED', 'REVIEW', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY', 'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES', 'ALL',
    ]);
    expect(staffOrdersCopy.tabs.REFUNDS_TO_SEND, 'Ticket 36: Refunds to send follows Refunds').toBe('Refunds to send');
    expect(staffOrdersCopy.caption.REFUNDS_TO_SEND)
      .toBe('Orders with an approved refund not yet recorded, oldest approval first');
    expect(staffOrdersCopy.tabs.REFUNDS, 'Ticket 35: the Refunds tab follows Cash to record').toBe('Refunds');
    expect(staffOrdersCopy.tabs.CASH_TO_RECORD).toBe('Cash to record');
    expect(staffOrdersCopy.caption.CASH_TO_RECORD)
      .toBe('Delivered orders with no cash collection recorded, oldest order first');
    expect(staffOrdersCopy.empty.CASH_TO_RECORD).toBe('No delivered orders are waiting for a cash record.');
    expect(staffOrdersCopy.paymentState).toBe('COD · not collected');
    expect(staffOrdersCopy.paymentStateCollected).toBe('COD · collected');
    expect(staffOrdersCopy.tabs.READY_FOR_DELIVERY).toBe('Ready');
    expect(staffOrdersCopy.status.READY_FOR_DELIVERY).toBe('Ready for delivery');
    expect(staffOrdersCopy.status.OUT_FOR_DELIVERY).toBe('Out for delivery');
    expect(staffOrdersCopy.tabs.REVIEW).toBe('Review');
    // Ticket 52 (plan 7.1): the Failed messages tab sits before All and is not a status filter.
    expect(staffOrdersCopy.tabs.MESSAGES).toBe('Failed messages');
    expect(staffOrdersCopy.caption.MESSAGES).toBe('Orders with a customer message to follow up, newest first');
    expect(staffOrdersCopy.empty.MESSAGES).toBe('No failed customer messages.');
    expect(staffOrdersCopy.caption.REVIEW).toBe('Orders waiting for review, oldest first');
    expect(staffOrdersCopy.empty.REVIEW).toBe('No orders waiting for review.');
    expect(staffOrdersCopy.status.CANCELLED).toBe('Cancelled');
    expect(staffOrdersCopy.review).toEqual({
      PENDING: 'Review pending', NOT_REQUIRED: 'Not needed', APPROVED: 'Approved', REJECTED: 'Rejected',
    });
  });

  it('builds a queue query with only status or review, and page', () => {
    expect(queueQuery('PLACED')).toBe('?status=PLACED&page=0');
    expect(queueQuery('CONFIRMED', 3)).toBe('?status=CONFIRMED&page=3');
    expect(queueQuery('REVIEW', 2)).toBe('?review=PENDING&page=2');
    expect(queueQuery('ALL', 1)).toBe('?page=1');
    expect(queueQuery('READY_FOR_DELIVERY')).toBe('?status=READY_FOR_DELIVERY&page=0');
    expect(queueQuery('CASH_TO_RECORD')).toBe('?collection=DUE&page=0');
    expect(queueQuery('CASH_TO_RECORD', 2)).toBe('?collection=DUE&page=2');
    expect(queueQuery('REFUNDS')).toBe('?refund=PENDING&page=0');
    expect(queueQuery('REFUNDS', 2)).toBe('?refund=PENDING&page=2');
    expect(queueQuery('REFUNDS_TO_SEND')).toBe('?refund=APPROVED&page=0');
    expect(queueQuery('REFUNDS_TO_SEND', 2)).toBe('?refund=APPROVED&page=2');
    expect(queueQuery('MESSAGES')).toBe('?messages=FAILED&page=0');
    expect(queueQuery('MESSAGES', 2)).toBe('?messages=FAILED&page=2');
  });
});

describe('expectQueuePage', () => {
  const older = item({ id: idB, placedAt: '2026-12-08T04:42:10Z' });
  const newer = item({ placedAt: '2026-12-08T04:42:10.123456Z' });

  it('accepts Placed oldest first and Confirmed or All newest first, comparing instants as times', () => {
    // '…10.123456Z' sorts before '…10Z' as a string but is the later instant.
    expect(expectQueuePage(queue([older, newer]), { page: 0, status: 'PLACED' }).items).toHaveLength(2);
    expect(() => expectQueuePage(queue([newer, older]), { page: 0, status: 'PLACED' })).toThrow();
    const confirmed = [newer, older].map((entry) => ({ ...entry, status: 'CONFIRMED' }));
    expect(() => expectQueuePage(queue(confirmed), { page: 0, status: 'CONFIRMED' })).not.toThrow();
    expect(() => expectQueuePage(queue([...confirmed].reverse()), { page: 0, status: 'CONFIRMED' })).toThrow();
    expect(() => expectQueuePage(queue([newer, { ...older, status: 'CONFIRMED' }]), { page: 0, status: 'ALL' })).not.toThrow();
    expect(() => expectQueuePage(queue([older, newer]), { page: 0, status: 'ALL' })).toThrow();
  });

  it('breaks ties on equal placedAt strings by id, ascending for Placed and descending otherwise', () => {
    const low = item({ id: idA });
    const high = item({ id: idB });
    expect(() => expectQueuePage(queue([low, high]), { page: 0, status: 'PLACED' })).not.toThrow();
    expect(() => expectQueuePage(queue([high, low]), { page: 0, status: 'PLACED' })).toThrow();
    expect(() => expectQueuePage(queue([high, low]), { page: 0, status: 'ALL' })).not.toThrow();
    expect(() => expectQueuePage(queue([low, high]), { page: 0, status: 'ALL' })).toThrow();
  });

  it('holds a filtered tab to its status and the item count to totalItems', () => {
    expect(() => expectQueuePage(queue([item({ status: 'CONFIRMED' })]), { page: 0, status: 'PLACED' })).toThrow();
    expect(() => expectQueuePage(queue([item()], { totalItems: 5 }), { page: 0, status: 'PLACED' })).toThrow();
    expect(() => expectQueuePage(queue([], { page: 3, totalItems: 41 }), { page: 3, status: 'PLACED' })).not.toThrow();
    expect(() => expectQueuePage(queue([item()], { page: 2, totalItems: 41 }), { page: 2, status: 'PLACED' })).not.toThrow();
    expect(() => expectQueuePage(queue([], { page: 1, totalItems: 41 }), { page: 1, status: 'PLACED' })).toThrow();
  });

  it('lists any Order status in the Failed messages tab, newest first, and still refuses a wrong order or count', () => {
    const mixed = [item({ id: idB, status: 'CANCELLED', review: 'REJECTED' }), item({ id: idA, status: 'OUT_FOR_DELIVERY', review: 'NOT_REQUIRED' }),
      item({ status: 'PLACED', placedAt: '2026-12-07T04:42:10Z', id: '1f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10' })];
    expect(expectQueuePage(queue(mixed), { page: 0, status: 'MESSAGES' }).items).toHaveLength(3);
    expect(() => expectQueuePage(queue([...mixed].reverse()), { page: 0, status: 'MESSAGES' }), 'ascending').toThrow();
    expect(() => expectQueuePage(queue([item({ status: 'UNKNOWN' })]), { page: 0, status: 'MESSAGES' }), 'unknown status').toThrow();
    expect(() => expectQueuePage(queue([item()], { totalItems: 5 }), { page: 0, status: 'MESSAGES' }), 'count').toThrow();
    // Equal placedAt strings: ids descending.
    expect(() => expectQueuePage(queue([item({ id: idA }), item({ id: idB })]), { page: 0, status: 'MESSAGES' })).toThrow();
    expect(() => expectQueuePage(queue([item({ id: idB }), item({ id: idA })]), { page: 0, status: 'MESSAGES' })).not.toThrow();
  });

  it('accepts Ticket 37\'s Cancelled status and Approved or Rejected review in the All and Placed tabs', () => {
    expect(() => expectQueuePage(queue([item({ status: 'CANCELLED', review: 'REJECTED' })]), { page: 0, status: 'ALL' }))
      .not.toThrow();
    expect(() => expectQueuePage(queue([item({ review: 'APPROVED' })]), { page: 0, status: 'PLACED' })).not.toThrow();
    expect(() => expectQueuePage(queue([item({ status: 'CANCELLED' })]), { page: 0, status: 'PLACED' })).toThrow();
  });

  it('holds the Review tab to pending Placed or Confirmed items, oldest first', () => {
    const older = item({ id: idB, placedAt: '2026-12-08T04:42:10Z' });
    const newer = item({ placedAt: '2026-12-08T04:42:10.123456Z', status: 'CONFIRMED' });
    expect(expectQueuePage(queue([older, newer]), { page: 0, status: 'REVIEW' }).items).toHaveLength(2);
    expect(() => expectQueuePage(queue([newer, older]), { page: 0, status: 'REVIEW' }), 'newest first').toThrow();
    expect(() => expectQueuePage(queue([item({ id: idA }), item({ id: idB })]), { page: 0, status: 'REVIEW' }))
      .not.toThrow();
    expect(() => expectQueuePage(queue([item({ id: idB }), item({ id: idA })]), { page: 0, status: 'REVIEW' }), 'ids descending')
      .toThrow();
    // Ticket 40 D6: a pending review stays listed after Mark ready, until pickup.
    expect(() => expectQueuePage(queue([item({ status: 'READY_FOR_DELIVERY' })]), { page: 0, status: 'REVIEW' }))
      .not.toThrow();
    for (const bad of [{ review: 'APPROVED' }, { review: 'REJECTED', status: 'CANCELLED' }, { review: 'NOT_REQUIRED' },
      { status: 'CANCELLED' }, { status: 'OUT_FOR_DELIVERY' }]) {
      expect(() => expectQueuePage(queue([item(bad)]), { page: 0, status: 'REVIEW' }), JSON.stringify(bad)).toThrow();
    }
  });

  it('holds Ticket 40\'s Ready tab to Ready for delivery items, newest first', () => {
    const ready = (overrides: Record<string, unknown>) => item({ status: 'READY_FOR_DELIVERY', review: 'APPROVED', ...overrides });
    const older = ready({ id: idB, placedAt: '2026-12-08T04:42:10Z' });
    const newer = ready({ placedAt: '2026-12-08T04:42:10.123456Z' });
    expect(() => expectQueuePage(queue([newer, older]), { page: 0, status: 'READY_FOR_DELIVERY' })).not.toThrow();
    expect(() => expectQueuePage(queue([older, newer]), { page: 0, status: 'READY_FOR_DELIVERY' }), 'oldest first')
      .toThrow();
    expect(() => expectQueuePage(queue([item({ status: 'CONFIRMED' })]), { page: 0, status: 'READY_FOR_DELIVERY' }))
      .toThrow();
    expect(() => expectQueuePage(queue([ready({ status: 'OUT_FOR_DELIVERY' })]), { page: 0, status: 'ALL' }))
      .not.toThrow();
  });

  it('holds Ticket 42\'s Cash to record tab to Delivered items, oldest first', () => {
    const delivered = (overrides: Record<string, unknown>) => item({ status: 'DELIVERED', review: 'APPROVED', ...overrides });
    const older = delivered({ id: idB, placedAt: '2026-12-08T04:42:10Z' });
    const newer = delivered({ placedAt: '2026-12-08T04:42:10.123456Z' });
    expect(expectQueuePage(queue([older, newer]), { page: 0, status: 'CASH_TO_RECORD' }).items).toHaveLength(2);
    expect(() => expectQueuePage(queue([newer, older]), { page: 0, status: 'CASH_TO_RECORD' }), 'newest first').toThrow();
    expect(() => expectQueuePage(queue([delivered({ id: idA }), delivered({ id: idB })]), { page: 0, status: 'CASH_TO_RECORD' }))
      .not.toThrow();
    expect(() => expectQueuePage(queue([delivered({ id: idB }), delivered({ id: idA })]), { page: 0, status: 'CASH_TO_RECORD' }),
      'ids descending').toThrow();
    for (const status of ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'RETURNED', 'CANCELLED']) {
      expect(() => expectQueuePage(queue([delivered({ status })]), { page: 0, status: 'CASH_TO_RECORD' }), status).toThrow();
    }
    expect(() => expectQueuePage(queue([delivered({ status: 'DELIVERED' })]), { page: 0, status: 'ALL' })).not.toThrow();
    expect(() => expectQueuePage(queue([delivered({})]), { page: 0, status: 'PLACED' }), 'Delivered is no Placed item').toThrow();
  });

  it('refuses a wrong page, size, extra key, bad item and a nested forbidden key', () => {
    expect(() => expectQueuePage(queue([item()]), { page: 1, status: 'PLACED' })).toThrow();
    expect(() => expectQueuePage(queue([item()], { size: 50 }), { page: 0, status: 'PLACED' })).toThrow();
    expect(() => expectQueuePage({ ...queue([item()]), counts: {} }, { page: 0, status: 'PLACED' })).toThrow();
    for (const bad of [{ id: idA.toUpperCase() }, { trackingNumber: 'MW-7K3Q-92XI' }, { status: 'SHIPPED' },
      { review: 'ON_HOLD' }, { orderType: 'STAFF' }, { paymentMethod: 'CARD' }, { total: '67.2' },
      { placedAt: '2026-12-08T10:42:10+06:00' }]) {
      expect(() => expectQueuePage(queue([item(bad)]), { page: 0, status: 'ALL' }), JSON.stringify(bad)).toThrow();
    }
    expect(() => expectQueuePage(queue([{ ...item(), email: 'k@example.test' }]), { page: 0, status: 'ALL' })).toThrow();
    expect(() => expectQueuePage(queue([{ ...item(), lines: [] }]), { page: 0, status: 'ALL' })).toThrow();
  });
});

describe('expectStaffOrderDetail', () => {
  it('accepts the plan §4.3 example against its stored snapshot', () => {
    const checked = expectStaffOrderDetail(detail(), stored, { id: idA, placedAt: example.placedAt });
    expect(checked.version).toBe(1);
    expect(checked.history.at(-1)?.actor).toBe('moderator.m');
  });

  it('accepts a placed Order with version 0 and the placement entry only', () => {
    expect(expectStaffOrderDetail(placedDetail(), placedStored).status).toBe('PLACED');
    expect(() => expectStaffOrderDetail(detail({ status: 'PLACED' }), placedStored)).toThrow();
    expect(() => expectStaffOrderDetail(placedDetail(), stored)).toThrow();
  });

  it('refuses drift in version, history, review, type, payment, lines or delivery', () => {
    const line = example.lines[0];
    for (const [what, body] of [
      ['a version that skips', detail({ version: 2 })],
      ['a placement entry with an actor', detail({ history: [{ ...example.history[0], actor: 'x' }, example.history[1]] })],
      ['a placement entry at another time', detail({ history: [{ ...example.history[0], at: '2026-12-08T04:42:11Z' }, example.history[1]] })],
      ['a confirmed Order without its entry', detail({ history: [example.history[0]] })],
      ['two confirmations', detail({ history: [...example.history, example.history[1]], version: 2 })],
      ['a non-UTC history time', detail({ history: [example.history[0], { ...example.history[1], at: '2026-12-08T11:10:02+06:00' }] })],
      ['review not pending for a flagged line', detail({ review: 'NOT_REQUIRED' })],
      ['a guest Order as an account Order', detail({ orderType: 'ACCOUNT' })],
      ['a collected payment without its entry', detail({ payment: { ...example.payment, state: 'COLLECTED', collected: '67.25' } })],
      ['a payable that is not the total', detail({ payment: { ...example.payment, payable: '67.00' } })],
      ['the old two-key payment', detail({ payment: { method: 'COD', state: 'NOT_COLLECTED' } })],
      ['requiresReview off', detail({ lines: [{ ...line, requiresReview: false }] })],
      ['another generic name', detail({ lines: [{ ...line, genericName: 'Paracetamol' }] })],
      ['a renamed line', detail({ lines: [{ ...line, name: 'Renamed' }] })],
      ['another saving', detail({ summary: { ...example.summary, saving: '1.00' } })],
      ['another city', detail({ delivery: { ...example.delivery, city: 'Khulna' } })],
      ['another id', detail({ id: idB })],
    ] as [string, unknown][]) {
      expect(() => expectStaffOrderDetail(body, stored, { id: idA }), what).toThrow();
    }
  });

  it('requires guestAccess {credentialVersion >= 1} for a guest Order and null for an account Order', () => {
    const account = { ...stored, customerUsername: 'customer.k' };
    expect(expectStaffOrderDetail(detail({ orderType: 'ACCOUNT', guestAccess: null }), account).guestAccess).toBeNull();
    for (const [what, body, order] of [
      ['an account Order with guestAccess', detail({ orderType: 'ACCOUNT' }), account],
      ['a guest Order with null', detail({ guestAccess: null }), stored],
      ['a missing guestAccess', (() => { const rest: Record<string, unknown> = detail(); delete rest.guestAccess; return rest; })(), stored],
      ['an extra key', detail({ guestAccess: { credentialVersion: 1, history: [] } }), stored],
      ['version 0', detail({ guestAccess: { credentialVersion: 0 } }), stored],
      ['a fractional version', detail({ guestAccess: { credentialVersion: 1.5 } }), stored],
      ['a string version', detail({ guestAccess: { credentialVersion: '1' } }), stored],
    ] as [string, unknown, typeof stored][]) {
      expect(() => expectStaffOrderDetail(body, order), what).toThrow();
    }
  });

  it('refuses a profile or internal key at any depth', () => {
    expect(() => expectStaffOrderDetail({ ...detail(), email: 'k@example.test' }, stored)).toThrow();
    expect(() => expectStaffOrderDetail(detail({ delivery: { ...example.delivery, addresses: [] } }), stored)).toThrow();
    expect(() => expectStaffOrderDetail(detail({ lines: [{ ...example.lines[0], mrp: '30.00' }] }), stored)).toThrow();
  });
});

describe('expectStaffOrderDetail with Ticket 37 reviews', () => {
  const approval = { decision: 'APPROVED', contentsRevision: 1, at: '2026-12-08T05:00:00Z', actor: 'moderator.m', reason: null };
  const rejection = {
    decision: 'REJECTED', contentsRevision: 1, at: '2026-12-08T05:20:00Z', actor: 'admin.a', reason: 'Out of stock locally.',
  };
  const cancelled = { status: 'CANCELLED', at: rejection.at, actor: rejection.actor, note: null, byCustomer: false };
  const cancelledStored: StoredOrder = { ...stored, status: 'CANCELLED' };
  const plainStored: StoredOrder = { ...placedStored, lines: [{ ...stored.lines[0], requireValidation: false }] };
  const plainLine = { ...example.lines[0], requiresReview: false };
  const approvedPlaced = () => detail({ status: 'PLACED', review: 'APPROVED', version: 1, history: [example.history[0]],
    reviews: [approval] });
  const rejectedPlaced = () => detail({ status: 'CANCELLED', review: 'REJECTED', version: 1,
    history: [example.history[0], cancelled], reviews: [rejection] });

  it('accepts an approved Order and a rejected, cancelled Order with the expected review', () => {
    expect(expectStaffOrderDetail(approvedPlaced(), placedStored, { review: 'APPROVED' }).reviews).toHaveLength(1);
    expect(expectStaffOrderDetail(rejectedPlaced(), cancelledStored, { review: 'REJECTED' }).status).toBe('CANCELLED');
    const confirmedThenRejected = detail({ status: 'CANCELLED', review: 'REJECTED', version: 2,
      history: [...example.history, cancelled], reviews: [rejection] });
    expect(expectStaffOrderDetail(confirmedThenRejected, cancelledStored, { review: 'REJECTED' }).version).toBe(2);
    const approvedThenRejected = detail({ status: 'CANCELLED', review: 'REJECTED', version: 2,
      history: [example.history[0], cancelled], reviews: [approval, rejection] });
    expect(() => expectStaffOrderDetail(approvedThenRejected, cancelledStored, { review: 'REJECTED' })).not.toThrow();
  });

  it('defaults to the derived review and refuses a state the caller did not expect', () => {
    expect(() => expectStaffOrderDetail(approvedPlaced(), placedStored), 'APPROVED where PENDING was derived').toThrow();
    expect(() => expectStaffOrderDetail(placedDetail(), placedStored, { review: 'APPROVED' }), 'PENDING').toThrow();
    expect(() => expectStaffOrderDetail(detail({ status: 'PLACED', review: 'APPROVED', version: 0,
      history: [example.history[0]], lines: [plainLine] }), plainStored, { review: 'APPROVED' }), 'unflagged APPROVED')
      .toThrow();
    expect(expectStaffOrderDetail(detail({ status: 'PLACED', review: 'NOT_REQUIRED', version: 0,
      history: [example.history[0]], lines: [plainLine] }), plainStored).review).toBe('NOT_REQUIRED');
  });

  it('checks the version against the expected orders.version when one is given', () => {
    // An approval after a contents revision: version 2 with one decision (Ticket 37 P2 seed).
    const revised = detail({ ...approvedPlaced(), version: 2, reviews: [{ ...approval, contentsRevision: 2 }] });
    expect(() => expectStaffOrderDetail(revised, placedStored, { review: 'APPROVED' }), 'derived 1').toThrow();
    expect(expectStaffOrderDetail(revised, placedStored, { review: 'APPROVED', version: 2 }).version).toBe(2);
    expect(() => expectStaffOrderDetail(approvedPlaced(), placedStored, { review: 'APPROVED', version: 2 })).toThrow();
  });

  it('refuses drift in reviews, the rejection and the cancellation', () => {
    const cases: [string, unknown, StoredOrder, Parameters<typeof expectStaffOrderDetail>[2]][] = [
      ['a missing reviews key', (() => { const rest: Record<string, unknown> = placedDetail(); delete rest.reviews; return rest; })(),
        placedStored, {}],
      ['an extra review key', detail({ ...approvedPlaced(), reviews: [{ ...approval, note: 'x' }] }), placedStored, { review: 'APPROVED' }],
      ['an unknown decision', detail({ ...approvedPlaced(), reviews: [{ ...approval, decision: 'ON_HOLD' }] }), placedStored,
        { review: 'APPROVED' }],
      ['an approval with a reason', detail({ ...approvedPlaced(), reviews: [{ ...approval, reason: 'ok' }] }), placedStored,
        { review: 'APPROVED' }],
      ['revision 0', detail({ ...approvedPlaced(), reviews: [{ ...approval, contentsRevision: 0 }] }), placedStored,
        { review: 'APPROVED' }],
      ['a non-UTC review time', detail({ ...approvedPlaced(), reviews: [{ ...approval, at: '2026-12-08T11:00:00+06:00' }] }),
        placedStored, { review: 'APPROVED' }],
      ['a review before the placement', detail({ ...approvedPlaced(), reviews: [{ ...approval, at: '2026-12-08T04:00:00Z' }] }),
        placedStored, { review: 'APPROVED' }],
      ['APPROVED without an approval', detail({ ...approvedPlaced(), reviews: [], version: 0 }), placedStored, { review: 'APPROVED' }],
      ['a rejection without a reason', detail({ ...rejectedPlaced(), reviews: [{ ...rejection, reason: null }] }),
        cancelledStored, { review: 'REJECTED' }],
      ['a blank reason', detail({ ...rejectedPlaced(), reviews: [{ ...rejection, reason: '   ' }] }), cancelledStored,
        { review: 'REJECTED' }],
      ['a 501-unit reason', detail({ ...rejectedPlaced(), reviews: [{ ...rejection, reason: 'x'.repeat(501) }] }),
        cancelledStored, { review: 'REJECTED' }],
      ['a rejection without the cancellation', detail({ ...rejectedPlaced(), status: 'PLACED', history: [example.history[0]] }),
        placedStored, { review: 'REJECTED' }],
      ['a cancellation by another actor', detail({ ...rejectedPlaced(), history: [example.history[0], { ...cancelled, actor: 'x' }] }),
        cancelledStored, { review: 'REJECTED' }],
      ['a cancellation at another time', detail({ ...rejectedPlaced(),
        history: [example.history[0], { ...cancelled, at: '2026-12-08T05:21:00Z' }] }), cancelledStored, { review: 'REJECTED' }],
      ['a rejection not last', detail({ ...rejectedPlaced(), reviews: [rejection, { ...approval, at: '2026-12-08T05:30:00Z' }],
        version: 2 }), cancelledStored, { review: 'REJECTED' }],
      ['reviews out of order', detail({ ...rejectedPlaced(), reviews: [{ ...approval, at: '2026-12-08T05:30:00Z' }, rejection],
        version: 2 }), cancelledStored, { review: 'REJECTED' }],
      ['CANCELLED before CONFIRMED', detail({ ...rejectedPlaced(), history: [example.history[0], cancelled, example.history[1]],
        version: 2 }), cancelledStored, { review: 'REJECTED' }],
      ['a cancelled Order still REVIEW pending', detail({ ...rejectedPlaced(), review: 'PENDING' }), cancelledStored, {}],
      ['a decision on an Order that needs none', detail({ status: 'PLACED', review: 'NOT_REQUIRED', version: 1,
        history: [example.history[0]], lines: [plainLine], reviews: [approval] }), plainStored, {}],
    ];
    for (const [what, body, order, expected] of cases) {
      expect(() => expectStaffOrderDetail(body, order, expected), what).toThrow();
    }
  });
});

describe('expectStaffOrderDetail with Ticket 40 dispatch', () => {
  const confirmed = example.history[1];
  const readyAt = '2026-12-08T06:00:00.000001Z';
  const readyEntry = { status: 'READY_FOR_DELIVERY', at: readyAt, actor: 'moderator.m', note: null, byCustomer: false };
  const outEntry = { status: 'OUT_FOR_DELIVERY', at: '2026-12-08T07:00:00Z', actor: 'dp.one', note: null, byCustomer: false };
  const first = { deliveryPerson: 'dp.one', at: readyAt, actor: 'moderator.m' };
  const second = { deliveryPerson: 'dp.two', at: '2026-12-08T06:30:00Z', actor: 'admin.a' };
  const plainStored = (status: string): StoredOrder => ({ ...stored, status,
    lines: [{ ...stored.lines[0], requireValidation: false }] });
  const plainLine = { ...example.lines[0], requiresReview: false };
  const ready = (overrides: Record<string, unknown> = {}) => detail({ status: 'READY_FOR_DELIVERY', review: 'NOT_REQUIRED',
    version: 2, lines: [plainLine], history: [example.history[0], confirmed, readyEntry],
    deliveryPerson: { username: 'dp.one', eligible: true }, assignments: [first], ...overrides });

  it('accepts a ready, a reassigned and an out-for-delivery Order with the derived version', () => {
    expect(expectStaffOrderDetail(ready(), plainStored('READY_FOR_DELIVERY')).deliveryPerson?.username).toBe('dp.one');
    const reassigned = ready({ version: 3, deliveryPerson: { username: 'dp.two', eligible: false }, assignments: [first, second] });
    expect(expectStaffOrderDetail(reassigned, plainStored('READY_FOR_DELIVERY')).assignments).toHaveLength(2);
    const out = ready({ status: 'OUT_FOR_DELIVERY', version: 3, history: [example.history[0], confirmed, readyEntry, outEntry] });
    expect(expectStaffOrderDetail(out, plainStored('OUT_FOR_DELIVERY')).status).toBe('OUT_FOR_DELIVERY');
    const cancelledReady = ready({ status: 'CANCELLED', version: 3, deliveryPerson: { username: 'dp.one', eligible: true },
      history: [example.history[0], confirmed, readyEntry, { status: 'CANCELLED', at: '2026-12-08T06:40:00Z', actor: 'admin.a', note: 'Customer called.', byCustomer: false }] });
    expect(() => expectStaffOrderDetail(cancelledReady, plainStored('CANCELLED'))).not.toThrow();
  });

  it('keeps a deleted user\'s earlier assignment as null and does not scan deliveryPerson.username as a leak', () => {
    // The current assignee cannot be deleted (no ON DELETE on orders.delivery_person_user_id); an earlier one can.
    const deleted = ready({ version: 3, deliveryPerson: { username: 'dp.two', eligible: true },
      assignments: [{ ...first, deliveryPerson: null }, second] });
    expect(() => expectStaffOrderDetail(deleted, plainStored('READY_FOR_DELIVERY'))).not.toThrow();
    expect(() => expectStaffOrderDetail(ready({ deliveryPerson: { username: 'dp.one', eligible: true, mobile: '017' } }),
      plainStored('READY_FOR_DELIVERY')), 'a deliveryPerson profile key').toThrow();
  });

  it('refuses drift in deliveryPerson, assignments, history order and version', () => {
    const readyStored = plainStored('READY_FOR_DELIVERY');
    const cases: [string, unknown][] = [
      ['a missing assignments key', (() => { const rest: Record<string, unknown> = ready(); delete rest.assignments; return rest; })()],
      ['a missing deliveryPerson key', (() => { const rest: Record<string, unknown> = ready(); delete rest.deliveryPerson; return rest; })()],
      ['no assignee on a Ready Order', ready({ deliveryPerson: null })],
      ['no assignment on a Ready Order', ready({ assignments: [], deliveryPerson: { username: 'dp.one', eligible: true } })],
      ['another assignee than the last assignment', ready({ deliveryPerson: { username: 'dp.two', eligible: true } })],
      ['a string eligible', ready({ deliveryPerson: { username: 'dp.one', eligible: 'true' } })],
      ['an extra assignment key', ready({ assignments: [{ ...first, version: 2 }] })],
      ['a first assignment at another time', ready({ assignments: [{ ...first, at: '2026-12-08T06:00:01Z' }] })],
      ['a first assignment by another actor', ready({ assignments: [{ ...first, actor: 'admin.a' }] })],
      ['assignments out of order', ready({ version: 3, assignments: [first, { ...second, at: '2026-12-08T05:59:00Z' }],
        deliveryPerson: { username: 'dp.two', eligible: true } })],
      ['a reassignment without its version bump', ready({ assignments: [first, second],
        deliveryPerson: { username: 'dp.two', eligible: true } })],
      ['Ready without Confirmed', ready({ version: 1, history: [example.history[0], readyEntry] })],
      ['Out without Ready', ready({ status: 'OUT_FOR_DELIVERY', history: [example.history[0], confirmed, outEntry] })],
      ['an assignee on a Confirmed Order', detail({ deliveryPerson: { username: 'dp.one', eligible: true } })],
      ['an assignment on a Confirmed Order', detail({ assignments: [first] })],
    ];
    for (const [what, body] of cases) {
      expect(() => expectStaffOrderDetail(body, readyStored), what).toThrow();
    }
    expect(() => expectStaffOrderDetail(ready({ status: 'OUT_FOR_DELIVERY', version: 3,
      history: [example.history[0], confirmed, readyEntry, outEntry, { status: 'CANCELLED', at: '2026-12-08T08:00:00Z',
        actor: 'admin.a', note: 'Customer called.', byCustomer: false }] }), plainStored('OUT_FOR_DELIVERY')), 'a cancellation after pickup').toThrow();
  });
});

describe('Ticket 41: delivery outcomes in the staff projection', () => {
  const confirmed = example.history[1];
  const readyAt = '2026-12-08T06:00:00.000001Z';
  const retryAt = '2026-12-08T09:00:00Z';
  const entry = (status: string, at: string, actor: string, note: string | null = null) => ({ status, at, actor, note, byCustomer: false });
  const readyEntry = entry('READY_FOR_DELIVERY', readyAt, 'moderator.m');
  const outEntry = entry('OUT_FOR_DELIVERY', '2026-12-08T07:00:00Z', 'dp.one');
  const failedEntry = entry('FAILED_DELIVERY', '2026-12-08T08:00:00Z', 'dp.one', 'Nobody answered the door.');
  const retryEntry = entry('OUT_FOR_DELIVERY', retryAt, 'moderator.m');
  const first = { deliveryPerson: 'dp.one', at: readyAt, actor: 'moderator.m' };
  const retried = { deliveryPerson: 'dp.two', at: retryAt, actor: 'moderator.m' };
  const plainLine = { ...example.lines[0], requiresReview: false };
  const plainStored = (status: string): StoredOrder => ({ ...stored, status,
    lines: [{ ...stored.lines[0], requireValidation: false }] });
  const base = [example.history[0], confirmed, readyEntry, outEntry];
  const outcome = (status: string, history: unknown[], version: number, overrides: Record<string, unknown> = {}) =>
    detail({ status, review: 'NOT_REQUIRED', version, lines: [plainLine], history,
      deliveryPerson: { username: 'dp.one', eligible: true }, assignments: [first], ...overrides });

  it('accepts Delivered, Failed, a retry and Returned with the derived version', () => {
    const delivered = outcome('DELIVERED', [...base, entry('DELIVERED', '2026-12-08T08:00:00Z', 'dp.one')], 4);
    expect(expectStaffOrderDetail(delivered, plainStored('DELIVERED')).status).toBe('DELIVERED');
    const failed = outcome('FAILED_DELIVERY', [...base, failedEntry], 4);
    expect(expectStaffOrderDetail(failed, plainStored('FAILED_DELIVERY')).history.at(-1)?.note).toBe('Nobody answered the door.');
    const retriedOut = outcome('OUT_FOR_DELIVERY', [...base, failedEntry, retryEntry], 5,
      { deliveryPerson: { username: 'dp.two', eligible: true }, assignments: [first, retried] });
    expect(() => expectStaffOrderDetail(retriedOut, plainStored('OUT_FOR_DELIVERY'))).not.toThrow();
    const returned = outcome('RETURNED', [...base, failedEntry, entry('RETURNED', '2026-12-08T10:00:00Z', 'admin.a')], 5);
    expect(() => expectStaffOrderDetail(returned, plainStored('RETURNED'))).not.toThrow();
    // A retry to the same person writes no assignment here, and one more version only through its transition.
    const sameRetry = outcome('OUT_FOR_DELIVERY', [...base, failedEntry, retryEntry], 5);
    expect(() => expectStaffOrderDetail(sameRetry, plainStored('OUT_FOR_DELIVERY'))).not.toThrow();
  });

  it('refuses a note off a Failed entry, a bad note, a final status that moves on and a cancellation after pickup', () => {
    const cases: [string, unknown, string][] = [
      ['no note on a Failed entry', outcome('FAILED_DELIVERY', [...base, { ...failedEntry, note: null }], 4), 'FAILED_DELIVERY'],
      ['a blank note', outcome('FAILED_DELIVERY', [...base, { ...failedEntry, note: '  ' }], 4), 'FAILED_DELIVERY'],
      ['a 501-character note', outcome('FAILED_DELIVERY', [...base, { ...failedEntry, note: 'a'.repeat(501) }], 4), 'FAILED_DELIVERY'],
      ['a note on a Delivered entry', outcome('DELIVERED', [...base, entry('DELIVERED', '2026-12-08T08:00:00Z', 'dp.one', 'x')], 4), 'DELIVERED'],
      ['a missing note key', outcome('DELIVERED', [...base, { status: 'DELIVERED', at: '2026-12-08T08:00:00Z', actor: 'dp.one', byCustomer: false }], 4), 'DELIVERED'],
      ['Delivered then Failed', outcome('FAILED_DELIVERY', [...base, entry('DELIVERED', '2026-12-08T08:00:00Z', 'dp.one'),
        { ...failedEntry, at: '2026-12-08T08:30:00Z' }], 5), 'FAILED_DELIVERY'],
      ['Returned then Out', outcome('OUT_FOR_DELIVERY', [...base, failedEntry, entry('RETURNED', '2026-12-08T09:00:00Z', 'admin.a'),
        { ...retryEntry, at: '2026-12-08T10:00:00Z' }], 6), 'OUT_FOR_DELIVERY'],
      ['Failed without Out', outcome('FAILED_DELIVERY', [example.history[0], confirmed, readyEntry, failedEntry], 3), 'FAILED_DELIVERY'],
      ['Delivered from Failed', outcome('DELIVERED', [...base, failedEntry, entry('DELIVERED', '2026-12-08T09:00:00Z', 'dp.one')], 5), 'DELIVERED'],
      ['a version that skips the failure', outcome('FAILED_DELIVERY', [...base, failedEntry], 3), 'FAILED_DELIVERY'],
      ['no assignee on a Delivered Order', outcome('DELIVERED', [...base, entry('DELIVERED', '2026-12-08T08:00:00Z', 'dp.one')], 4,
        { deliveryPerson: null }), 'DELIVERED'],
    ];
    for (const [what, body, status] of cases) {
      expect(() => expectStaffOrderDetail(body, plainStored(status)), what).toThrow();
    }
  });

  it('sorts the Failed delivery queue like Placed, oldest first', () => {
    const older = item({ status: 'FAILED_DELIVERY', placedAt: '2026-12-08T04:00:00Z', id: idA });
    const newer = item({ status: 'FAILED_DELIVERY', placedAt: '2026-12-08T05:00:00Z', id: idB });
    expect(() => expectQueuePage(queue([older, newer]), { page: 0, status: 'FAILED_DELIVERY' })).not.toThrow();
    expect(() => expectQueuePage(queue([newer, older]), { page: 0, status: 'FAILED_DELIVERY' })).toThrow();
    expect(() => expectQueuePage(queue([item({ status: 'OUT_FOR_DELIVERY' })]), { page: 0, status: 'FAILED_DELIVERY' })).toThrow();
  });

  it('words the Failed delivery tab, its caption and empty state and the three statuses', () => {
    expect(staffOrdersCopy.tabs.FAILED_DELIVERY).toBe('Failed delivery');
    expect(staffOrdersCopy.caption.FAILED_DELIVERY).toBe('Orders whose delivery failed, oldest order first');
    expect(staffOrdersCopy.empty.FAILED_DELIVERY).toBe('No failed deliveries.');
    expect([staffOrdersCopy.status.DELIVERED, staffOrdersCopy.status.FAILED_DELIVERY, staffOrdersCopy.status.RETURNED])
      .toEqual(['Delivered', 'Failed delivery', 'Returned']);
    expect(historyEntryKeys).toEqual(['actor', 'at', 'byCustomer', 'note', 'status']);
  });
});

describe('Ticket 38: cancellations in the staff history', () => {
  const plainLine = { ...example.lines[0], requiresReview: false };
  const plainStored: StoredOrder = { ...stored, status: 'CANCELLED', lines: [{ ...stored.lines[0], requireValidation: false }] };
  const at = '2026-12-08T06:40:00Z';
  const cancelledConfirmed = (entry: Record<string, unknown>) => detail({ status: 'CANCELLED', review: 'NOT_REQUIRED',
    version: 2, lines: [plainLine], history: [...example.history, { status: 'CANCELLED', at, ...entry }] });

  it('accepts a customer cancellation without actor or note and a staff cancellation with its reason', () => {
    expect(expectStaffOrderDetail(cancelledConfirmed({ actor: null, note: null, byCustomer: true }), plainStored)
      .history.at(-1)?.byCustomer).toBe(true);
    expect(expectStaffOrderDetail(cancelledConfirmed({ actor: 'moderator.m', note: 'Customer called.', byCustomer: false }),
      plainStored).history.at(-1)?.note).toBe('Customer called.');
  });

  it('refuses a customer entry with an actor or note, a staff cancellation without a reason and byCustomer off CANCELLED', () => {
    const cases: [string, unknown][] = [
      ['a customer entry with an actor', cancelledConfirmed({ actor: 'k.one', note: null, byCustomer: true })],
      ['a customer entry with a note', cancelledConfirmed({ actor: null, note: 'x', byCustomer: true })],
      ['a staff cancellation without a reason', cancelledConfirmed({ actor: 'moderator.m', note: null, byCustomer: false })],
      ['a blank reason', cancelledConfirmed({ actor: 'moderator.m', note: '  ', byCustomer: false })],
      ['a string byCustomer', cancelledConfirmed({ actor: null, note: null, byCustomer: 'true' })],
      ['a missing byCustomer', cancelledConfirmed({ actor: null, note: null })],
    ];
    for (const [what, body] of cases) {
      expect(() => expectStaffOrderDetail(body, plainStored), what).toThrow();
    }
    expect(() => expectStaffOrderDetail(detail(), stored), 'the positive control').not.toThrow();
    expect(() => expectStaffOrderDetail(detail({ history: [example.history[0], { ...example.history[1], byCustomer: true }] }),
      stored), 'byCustomer on a Confirmed entry').toThrow();
  });
});

describe('answers and queries', () => {
  it('reads a private staff answer and refuses caching or a cookie', async () => {
    await expect(expectStaffJson(fakeResponse(200, queue([])))).resolves.toEqual(queue([]));
    await expect(expectStaffJson(fakeResponse(200, {}, { 'cache-control': 'max-age=60' }))).rejects.toThrow();
    await expect(expectStaffJson(fakeResponse(200, {}, { 'set-cookie': 'a=b' }))).rejects.toThrow();
    await expect(expectStaffJson(fakeResponse(200, {}, { 'set-cookie': 'XSRF-TOKEN=abc; Path=/api' }))).rejects.toThrow();
    await expect(expectStaffJson(fakeResponse(200, {}, { 'set-cookie': 'XSRF-TOKEN=; Max-Age=0; Path=/api\nMW_REFRESH=x' })))
      .rejects.toThrow();
    await expect(expectStaffJson(fakeResponse(200, queue([]), { 'set-cookie': 'XSRF-TOKEN=; Max-Age=0; Path=/api' })))
      .resolves.toEqual(queue([]));
    await expect(expectStaffJson(fakeResponse(409, { code: 'STALE_UPDATE' }), 409)).resolves.toEqual({ code: 'STALE_UPDATE' });
  });

  it('reads the bounded error envelope with the backend message and the echoed request id', async () => {
    const stale = { code: 'STALE_UPDATE', message: 'This record changed after you opened it. Reload and try again.',
      requestId: 'request-1' };
    await expect(expectStaleAnswer(fakeResponse(409, stale))).resolves.toBeUndefined();
    await expect(expectStaffError(fakeResponse(400, { ...stale, code: 'INVALID_REQUEST', message: 'The request is invalid.' }),
      400, 'INVALID_REQUEST')).resolves.toBeUndefined();
    await expect(expectStaffError(fakeResponse(415, { ...stale, code: 'INVALID_REQUEST', message: 'Other text.' }),
      415, 'INVALID_REQUEST', false)).resolves.toBeUndefined();
    await expect(expectStaleAnswer(fakeResponse(200, stale)), 'a 200').rejects.toThrow();
    await expect(expectStaleAnswer(fakeResponse(409, { ...stale, code: 'ORDER_STATUS_CONFLICT' })), 'another code')
      .rejects.toThrow();
    await expect(expectStaleAnswer(fakeResponse(409, { ...stale, message: 'Other text.' })), 'another message')
      .rejects.toThrow();
    await expect(expectStaleAnswer(fakeResponse(409, { ...stale, requestId: 'request-2' })), 'another request id')
      .rejects.toThrow();
    await expect(expectStaleAnswer(fakeResponse(409, { ...stale, status: 'PLACED' })), 'an extra key').rejects.toThrow();
    await expect(expectStaleAnswer(fakeResponse(409, stale, { 'cache-control': 'private' })), 'cacheable').rejects.toThrow();
  });

  it('accepts only the status or review key and page in a queue request', () => {
    expect(expectQueueQuery('?status=PLACED&page=2')).toEqual({ status: 'PLACED', page: 2 });
    expect(expectQueueQuery('?review=PENDING&page=1')).toEqual({ status: 'REVIEW', page: 1 });
    expect(expectQueueQuery('?status=READY_FOR_DELIVERY&page=0')).toEqual({ status: 'READY_FOR_DELIVERY', page: 0 });
    expect(expectQueueQuery('?collection=DUE&page=3')).toEqual({ status: 'CASH_TO_RECORD', page: 3 });
    expect(expectQueueQuery('?collection=DUE')).toEqual({ status: 'CASH_TO_RECORD', page: 0 });
    for (const bad of ['?collection=PAID', '?collection=due', '?collection=', '?collection=DUE&collection=DUE',
      '?collection=DUE&status=DELIVERED', '?collection=DUE&status=PLACED', '?collection=DUE&review=PENDING']) {
      expect(() => expectQueueQuery(bad), bad).toThrow();
    }
    for (const bad of ['?status=CANCELLED', '?status=OUT_FOR_DELIVERY', '?review=APPROVED', '?review=pending', '?review=PENDING&status=PLACED',
      '?review=PENDING&review=PENDING']) {
      expect(() => expectQueueQuery(bad), bad).toThrow();
    }
    // Ticket 35: refund=PENDING alone, once.
    expect(expectQueueQuery('?refund=PENDING&page=2')).toEqual({ status: 'REFUNDS', page: 2 });
    expect(expectQueueQuery('?refund=PENDING')).toEqual({ status: 'REFUNDS', page: 0 });
    // Ticket 36: refund=APPROVED alone, once, is the Refunds to send tab.
    expect(expectQueueQuery('?refund=APPROVED&page=2')).toEqual({ status: 'REFUNDS_TO_SEND', page: 2 });
    expect(expectQueueQuery('?refund=APPROVED')).toEqual({ status: 'REFUNDS_TO_SEND', page: 0 });
    for (const bad of ['?refund=approved', '?refund=APPROVED&status=PLACED', '?refund=APPROVED&review=PENDING',
      '?refund=APPROVED&collection=DUE', '?refund=APPROVED&messages=FAILED', '?refund=APPROVED&refund=APPROVED',
      '?refund=APPROVED&refund=PENDING', '?refund=COMPLETED']) {
      expect(() => expectQueueQuery(bad), bad).toThrow();
    }
    for (const bad of ['?refund=DECIDED', '?refund=pending', '?refund=', '?refund=PENDING&status=PLACED',
      '?refund=PENDING&review=PENDING', '?refund=PENDING&collection=DUE', '?refund=PENDING&messages=FAILED',
      '?refund=PENDING&refund=PENDING']) {
      expect(() => expectQueueQuery(bad), bad).toThrow();
    }
    // Ticket 52: messages=FAILED alone, once.
    expect(expectQueueQuery('?messages=FAILED&page=1')).toEqual({ status: 'MESSAGES', page: 1 });
    expect(expectQueueQuery('?messages=FAILED')).toEqual({ status: 'MESSAGES', page: 0 });
    for (const bad of ['?messages=SENT', '?messages=failed', '?messages=', '?messages=FAILED&status=PLACED',
      '?messages=FAILED&review=PENDING', '?messages=FAILED&messages=FAILED', '?messages=ALL']) {
      expect(() => expectQueueQuery(bad), bad).toThrow();
    }
    expect(expectQueueQuery('?page=0')).toEqual({ status: 'ALL', page: 0 });
    expect(expectQueueQuery('')).toEqual({ status: 'ALL', page: 0 });
    for (const bad of ['?status=placed', '?status=PLACED&status=CONFIRMED', '?page=-1', '?page=01', '?size=20',
      '?q=MW-7K3Q-92XD']) {
      expect(() => expectQueueQuery(bad), bad).toThrow();
    }
  });
});

describe('API client', () => {
  function fakeSession(answers: APIResponse[]) {
    const call = vi.fn(async () => answers.shift() ?? fakeResponse(500, {}));
    return { session: { call } as unknown as ApiSession, call };
  }

  it('sends the three routes with the session and exactly {version} as JSON', async () => {
    const { session, call } = fakeSession([]);
    const api = staffOrdersApi(session);
    await api.queue('?status=PLACED&page=0');
    await api.detail(idA);
    await api.confirm(idA, 3);
    await api.raw('POST', staffOrderRoutes.confirm(idA), 'version=3', { 'Content-Type': 'text/plain' }, null);
    expect(call.mock.calls).toEqual([
      ['GET', '/api/staff/orders?status=PLACED&page=0'],
      ['GET', `/api/staff/orders/${idA}`],
      ['POST', `/api/staff/orders/${idA}/confirm`, { data: '{"version":3}', headers: { 'Content-Type': 'application/json' } }],
      ['POST', `/api/staff/orders/${idA}/confirm`, { data: 'version=3', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });

  it('walks the tab until the Order is listed, and returns null after the last page', async () => {
    const filler = (index: number) => item({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, trackingNumber: 'MW-0000-0000',
      placedAt: `2026-12-08T04:${String(10 + Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}Z`,
    });
    const first = queue(Array.from({ length: 20 }, (_, index) => filler(index)), { totalItems: 21 });
    const second = queue([item({ placedAt: '2026-12-08T05:00:00Z' })], { page: 1, totalItems: 21 });
    const { session, call } = fakeSession([fakeResponse(200, first), fakeResponse(200, second)]);
    const hit = await findInQueue(session, tracking, 'PLACED');
    expect(hit?.pageIndex).toBe(1);
    expect(hit?.item.id).toBe(idA);
    expect(call.mock.calls.map((args) => (args as unknown[])[1])).toEqual([
      '/api/staff/orders?status=PLACED&page=0', '/api/staff/orders?status=PLACED&page=1',
    ]);
    const missing = fakeSession([fakeResponse(200, first), fakeResponse(200, second)]);
    expect(await findInQueue(missing.session, 'MW-1111-1111', 'PLACED')).toBeNull();
    expect(missing.call).toHaveBeenCalledTimes(2);
  });

  it('walks the Failed messages tab with messages=FAILED and finds an Order on its first page', async () => {
    const { session, call } = fakeSession([fakeResponse(200, queue([item({ status: 'CANCELLED' })]))]);
    const hit = await findInQueue(session, tracking, 'MESSAGES');
    expect(hit?.pageIndex).toBe(0);
    expect(call.mock.calls.map((args) => (args as unknown[])[1])).toEqual(['/api/staff/orders?messages=FAILED&page=0']);
  });

  it('signs a staff member in with Node fetch and returns the access token', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ accessToken: 'token-1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(signInFor({ username: 'moderator.m', password: 'secret' })()).resolves.toBe('token-1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe(`${apiUrl}/api/auth/login`);
    expect(JSON.parse(init.body as string)).toEqual({ identifier: 'moderator.m', password: 'secret' });
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    await expect(signInFor({ username: 'moderator.m', password: 'secret' })()).rejects.toThrow('answered 401');
  });
});

describe('capture files', () => {
  it('lists only complete capture files added after the baseline', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'mw-capture-'));
    try {
      writeFileSync(path.join(directory, 'SMS-a.json'), '{}');
      const baseline = captureNames(directory);
      writeFileSync(path.join(directory, 'EMAIL-b.json'), '{"subject":"x"}');
      writeFileSync(path.join(directory, 'EMAIL-c.json.tmp'), '{}');
      expect(newCaptures(directory, baseline)).toEqual([{ file: 'EMAIL-b.json', text: '{"subject":"x"}' }]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('SQL readers', () => {
  const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

  it('reads the audit rows of one Order with the version each recorded', () => {
    const rows = [{ fromStatus: 'PLACED', toStatus: 'CONFIRMED', actor: 'moderator.m', occurredAt: 'x', orderVersion: 1,
      hasRequestId: true }];
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify(rows));
    expect(statusEvents(tracking)).toEqual(rows);
    expect(sqlOf()).toContain(`${schema}.order_status_changes c LEFT JOIN ${schema}.users u`);
    expect(sqlOf()).toContain(`tracking_number = '${tracking}'`);
    expect(sqlOf()).toContain("'orderVersion', c.order_version");
  });

  it('reads the version column and the outbox rows by event type', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce('{"ORDER_PLACED": 1, "ORDER_CONFIRMED": 1}');
    expect(orderVersion(tracking)).toBe(1);
    expect(orderEventCounts(tracking)).toEqual({ ORDER_PLACED: 1, ORDER_CONFIRMED: 1 });
    expect(sqlOf(0)).toContain(`SELECT version FROM ${schema}.orders WHERE tracking_number = '${tracking}'`);
    expect(sqlOf(1)).toContain('GROUP BY e.event_type');
    vi.mocked(execFileSync).mockReturnValueOnce('');
    expect(() => orderVersion(tracking)).toThrow('orderVersion found no Order');
  });

  it('checks the Tracking Number and the schema before building SQL', () => {
    expect(() => statusEvents("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow('accepts only a Tracking Number');
    expect(() => orderEventCounts('mw-7k3q-92xd')).toThrow('accepts only a Tracking Number');
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => orderVersion(tracking)).toThrow('needs the schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('reads exactly one stored Order by Tracking Number', () => {
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([stored])).mockReturnValueOnce('[]');
    expect(storedOrderOf(tracking)).toEqual(stored);
    expect(sqlOf(0)).toContain(`o.tracking_number IN ('${tracking}')`);
    expect(() => storedOrderOf(tracking)).toThrow('storedOrderOf found no single Order');
    expect(() => storedOrderOf('MW-7K3Q')).toThrow('accepts only a Tracking Number');
  });

  it('drops the status and outbox count from the accepted snapshot', () => {
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify([stored]));
    const [snapshot] = acceptedSnapshot([tracking]);
    expect(snapshot).not.toHaveProperty('status');
    expect(snapshot).not.toHaveProperty('outbox');
    expect(snapshot.originalTotal).toBe('67.25');
  });
});

describe('request matchers and waiters', () => {
  const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

  it('tells the queue, detail and confirm routes apart on the API origin', () => {
    expect(isQueueRequest(at('/api/staff/orders?status=PLACED&page=0'), 'GET')).toBe(true);
    expect(isQueueRequest(at(`/api/staff/orders/${idA}`), 'GET')).toBe(false);
    expect(isQueueRequest(at('/api/staff/orders', 'http://example.test'), 'GET')).toBe(false);
    expect(isStaffDetailRequest(at(`/api/staff/orders/${idA}`), 'GET')).toBe(true);
    expect(isStaffDetailRequest(at('/api/staff/orders/not-a-uuid'), 'GET')).toBe(true);
    expect(isStaffDetailRequest(at(`/api/staff/orders/${idA}/confirm`), 'GET')).toBe(false);
    expect(isStaffDetailRequest(at('/api/staff/orders/notification-status'), 'POST')).toBe(false);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}/confirm`), 'POST')).toBe(true);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}/confirm`), 'GET')).toBe(false);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}`), 'POST')).toBe(false);
    expect(isStaffDetailRequest(at(`/api/staff/orders/${idA}/approve`), 'GET')).toBe(false);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}/approve`), 'POST')).toBe(false);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}/reject`), 'POST')).toBe(false);
  });

  it('waits for the next answered response of each route, skipping a 401', () => {
    const predicates: ((response: Response) => boolean)[] = [];
    const fakePage = {
      waitForResponse: (predicate: (response: Response) => boolean) => { predicates.push(predicate); return Promise.resolve(); },
    } as unknown as Page;
    void queueResponseWhere(fakePage);
    void staffDetailResponseWhere(fakePage);
    void confirmResponseWhere(fakePage);
    const answer = (status: number, requestPath: string, method = 'GET') => ({
      status: () => status, url: () => `${apiUrl}${requestPath}`, request: () => ({ method: () => method }),
    }) as unknown as Response;
    const [list, one, confirm] = predicates;
    expect(list(answer(200, '/api/staff/orders?page=0'))).toBe(true);
    expect(list(answer(401, '/api/staff/orders?page=0'))).toBe(false);
    expect(one(answer(404, `/api/staff/orders/${idA}`))).toBe(true);
    expect(one(answer(200, '/api/staff/orders'))).toBe(false);
    expect(confirm(answer(409, `/api/staff/orders/${idA}/confirm`, 'POST'))).toBe(true);
    expect(confirm(answer(401, `/api/staff/orders/${idA}/confirm`, 'POST'))).toBe(false);
  });
});

describe('leadingText', () => {
  // Ticket 42 adds a status chip inside the Payment summary, so the disclosure lookup matches the leading word only.
  it('accepts the name with or without a trailing status chip', () => {
    const payment = leadingText('Payment');
    expect(payment.test('Payment')).toBe(true);
    expect(payment.test('PaymentCOD · collected')).toBe(true);
    expect(payment.test('Payment COD · not collected')).toBe(true);
  });

  it('rejects a longer word, another summary and a chip without the name', () => {
    const payment = leadingText('Payment');
    expect(payment.test('Payments')).toBe(false);
    expect(payment.test('Delivery details')).toBe(false);
    expect(payment.test('COD · collected')).toBe(false);
  });

  it('escapes regular-expression characters in the name', () => {
    expect(leadingText('A.B').test('A.B')).toBe(true);
    expect(leadingText('A.B').test('AxB')).toBe(false);
  });
});

describe('expectPayment (Ticket 42, C4)', () => {
  const entry = (overrides: Record<string, unknown> = {}) => ({
    amount: '67.25', collectedAt: '2026-12-09T10:00:00Z', recordedAt: '2026-12-09T10:05:00.123456Z', actor: 'moderator.m',
    note: null, voidedAt: null, voidedBy: null, voidReason: null, ...overrides,
  });
  const voided = (overrides: Record<string, unknown> = {}) => entry({
    voidedAt: '2026-12-09T10:20:00Z', voidedBy: 'admin.a', voidReason: 'Entered by mistake', ...overrides,
  });
  const excessRequest = (amount: string) => ({
    id: idB, source: 'COLLECTION_EXCESS', state: 'PENDING_REVIEW', requestedAmount: amount, customerReason: null,
    requestedAt: '2026-12-09T10:30:00Z', approvedAmount: null, decisionReason: null, decidedBy: null, decidedAt: null,
  });
  /** `body` with the Ticket 35 refund keys its own figures imply when nobody asked a refund (expectPayment's default). */
  const noRequest = (body: Record<string, unknown>) => {
    const excess = body.excess !== '0.00';
    return {
      ...body, refunded: '0.00', openRefund: excess ? body.excess : '0.00', refundable: excess ? body.payable : body.collected,
      minApproval: excess ? '0.01' : null, ownOrder: false, refunds: excess ? [excessRequest(body.excess as string)] : [],
    };
  };
  const payment = (overrides: Record<string, unknown> = {}) =>
    ({ ...noRequest({ ...structuredClone(example.payment), ...overrides }), ...overrides });
  const collected = (...entries: unknown[]) => payment({
    state: 'COLLECTED', collected: (entries.at(-1) as { amount: string }).amount, collections: entries,
  });

  it('pins the key order of the payment and of an entry, and keeps the lists sorted', () => {
    expect(paymentKeyOrder).toEqual(['method', 'state', 'payable', 'collected', 'excess', 'collections',
      'refunded', 'openRefund', 'refundable', 'minApproval', 'ownOrder', 'refunds']);
    expect(collectionEntryKeyOrder).toEqual(['amount', 'collectedAt', 'recordedAt', 'actor', 'note', 'voidedAt', 'voidedBy', 'voidReason']);
    expect(paymentKeys).toEqual([...paymentKeyOrder].sort());
    expect(collectionEntryKeys).toEqual([...collectionEntryKeyOrder].sort());
  });

  it('accepts nothing collected by default and holds every field to it', () => {
    expect(expectPayment(payment(), '67.25').state).toBe('NOT_COLLECTED');
    for (const [what, body] of [
      ['a missing collections', (() => { const rest: Record<string, unknown> = payment(); delete rest.collections; return rest; })()],
      ['an extra key', { ...payment(), refundState: 'NONE' }],
      ['another key order', { state: 'NOT_COLLECTED', method: 'COD', payable: '67.25', collected: '0.00', excess: '0.00', collections: [] }],
      ['a payable that is not the total', payment({ payable: '67.20' })],
      ['a payable without cents', payment({ payable: '67.2' })],
      ['a collected amount without an entry', payment({ collected: '1.00' })],
      ['an excess without an entry', payment({ excess: '1.00' })],
      ['another method', payment({ method: 'CARD' })],
      ['an unknown state', payment({ state: 'PAID' })],
    ] as [string, unknown][]) {
      expect(() => expectPayment(body, '67.25'), what).toThrow();
    }
  });

  it('requires the Ticket 35 refund keys in order, and runs the given refund check instead of the no-request default', () => {
    expect(refundPaymentKeyOrder).toEqual(['refunded', 'openRefund', 'refundable', 'minApproval', 'ownOrder', 'refunds']);
    const seen: string[] = [];
    const check = (view: { ownOrder?: boolean }) => { seen.push(String(view.ownOrder)); };
    expect(expectPayment(payment({ ownOrder: true }), '67.25', { refund: check }).state).toBe('NOT_COLLECTED');
    expect(seen, 'the refund check ran once on the payment').toEqual(['true']);
    const front: Record<string, unknown> = payment();
    for (const key of refundPaymentKeyOrder) delete front[key];
    expect(() => expectPayment(front, '67.25'), 'the Ticket 42 shape lacks the refund keys').toThrow();
    const rest: Record<string, unknown> = payment();
    delete rest.ownOrder;
    expect(() => expectPayment(rest, '67.25', { refund: check }), 'a missing refund key').toThrow();
    const { refunds, ...others } = payment() as Record<string, unknown>;
    expect(() => expectPayment({ refunds, ...others }, '67.25', { refund: check }), 'refund keys in another order').toThrow();
  });

  it('defaults the refund keys to no customer request, with a pending excess request for an expected excess', () => {
    expect(() => expectPayment(payment(), '67.25')).not.toThrow();
    for (const [what, body] of [
      ['a completed refund', payment({ refunded: '1.00' })],
      ['an open refund', payment({ openRefund: '1.00' })],
      ['a refundable amount without cash', payment({ refundable: '67.25' })],
      ['a floor without a request', payment({ minApproval: '0.01' })],
      ['the staff member\'s own Order', payment({ ownOrder: true })],
      ['a request nobody expected', payment({ refunds: [excessRequest('1.00')] })],
    ] as [string, unknown][]) {
      expect(() => expectPayment(body, '67.25'), what).toThrow();
    }
    const over = noRequest({ ...collected(entry({ amount: '71.25', note: 'Customer rounded up' })), excess: '4.00' });
    const expected = { state: 'COLLECTED' as const, collected: '71.25', excess: '4.00', entries: 1 };
    expect(expectPayment(over, '67.25', expected).refundable, 'the payable stays refundable').toBe('67.25');
    expect(() => expectPayment({ ...over, refunds: [] }, '67.25', expected), 'the excess request is missing').toThrow();
    expect(() => expectPayment({ ...over, refunds: [{ ...excessRequest('4.00'), state: 'WITHDRAWN' }] }, '67.25', expected),
      'a withdrawn excess request is not the default').toThrow();
  });

  it('accepts one active entry as collected, with the amount as collected and no excess at the total', () => {
    const view = expectPayment(collected(entry()), '67.25', {
      state: 'COLLECTED', collected: '67.25', entries: 1, active: { amount: '67.25', actor: 'moderator.m', note: null },
    });
    expect(view.collections).toHaveLength(1);
    expect(() => expectPayment(collected(entry()), '67.25'), 'the default expects nothing collected').toThrow();
    expect(() => expectPayment(collected(entry()), '67.25', { state: 'COLLECTED', collected: '67.25', entries: 1, active: { amount: '1.00' } }))
      .toThrow();
    expect(() => expectPayment(collected(entry()), '67.25', { state: 'COLLECTED', collected: '67.25', entries: 1, active: { actor: 'admin.a' } }))
      .toThrow();
    expect(() => expectPayment(collected(entry()), '67.25', { state: 'COLLECTED', collected: '67.25', entries: 1, active: { note: 'x' } }))
      .toThrow();
    expect(() => expectPayment(collected(entry()), '67.25', {
      state: 'COLLECTED', collected: '67.25', entries: 1, active: { collectedAt: '2026-12-09T10:01:00Z' },
    })).toThrow();
    expect(() => expectPayment(collected(entry()), '67.25', {
      state: 'COLLECTED', collected: '67.25', entries: 1, active: { collectedAt: '2026-12-09T16:00:00+06:00' },
    })).not.toThrow();
  });

  it('derives the excess as max(0, collected - payable) and states the shortfall as no excess', () => {
    const over = collected(entry({ amount: '71.25', note: 'Customer rounded up' }));
    expect(expectPayment(noRequest({ ...over, excess: '4.00' }), '67.25', { state: 'COLLECTED', collected: '71.25', excess: '4.00', entries: 1 }).excess)
      .toBe('4.00');
    expect(() => expectPayment(over, '67.25', { state: 'COLLECTED', collected: '71.25', entries: 1 }), 'excess left at 0.00').toThrow();
    const short = collected(entry({ amount: '51.25', note: 'Customer short' }));
    expect(() => expectPayment(short, '67.25', { state: 'COLLECTED', collected: '51.25', entries: 1 })).not.toThrow();
    expect(() => expectPayment(noRequest({ ...short, excess: '16.00' }), '67.25', { state: 'COLLECTED', collected: '51.25', excess: '16.00', entries: 1 }),
      'a shortfall has no excess').toThrow();
  });

  it('names the field, never an amount, when a collected amount or excess disagrees', () => {
    const over = collected(entry({ amount: '71.25', note: 'Customer rounded up' }));
    for (const expected of [{ collected: '99.99' }, { collected: '71.25', excess: '8.88' }]) {
      let message = '';
      try {
        expectPayment(noRequest({ ...over, excess: '4.00' }), '67.25', { state: 'COLLECTED', entries: 1, ...expected });
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/the expected (collected amount|excess)/);
      expect(/\d+\.\d\d/.test(message), 'no money string in the failure').toBe(false);
    }
  });

  it('refuses a state that disagrees with the entries (D12) and more than one active entry', () => {
    expect(() => expectPayment(payment({ state: 'COLLECTED', collections: [entry()], collected: '67.25' }), '67.25',
      { state: 'NOT_COLLECTED', entries: 1 }), 'COLLECTED stated while not expected').toThrow();
    expect(() => expectPayment(payment({ state: 'NOT_COLLECTED', collections: [entry()], collected: '67.25' }), '67.25',
      { collected: '67.25', entries: 1 }), 'NOT_COLLECTED with an active entry').toThrow();
    expect(() => expectPayment(payment({ state: 'COLLECTED', collected: '67.25', collections: [entry(), entry({ recordedAt: '2026-12-09T10:06:00Z' })] }),
      '67.25', { state: 'COLLECTED', collected: '67.25', entries: 2 }), 'two active entries').toThrow();
    expect(() => expectPayment(payment({ state: 'COLLECTED', collected: '0.00', collections: [] }), '67.25', { state: 'COLLECTED' }),
      'COLLECTED with no entry').toThrow();
  });

  it('shows a voided entry as not collected, oldest first, and a re-record as collected by the newest', () => {
    const none = payment({ collections: [voided()] });
    expect(expectPayment(none, '67.25', { entries: 1, voided: 1 }).collections).toHaveLength(1);
    expect(() => expectPayment(none, '67.25'), 'the voided entry counts as an entry').toThrow();
    const again = collected(voided(), entry({ amount: '71.25', recordedAt: '2026-12-09T10:30:00Z', actor: 'admin.a', note: 'Excess' }));
    expect(() => expectPayment(noRequest({ ...again, excess: '4.00' }), '67.25',
      { state: 'COLLECTED', collected: '71.25', excess: '4.00', entries: 2, voided: 1, active: { actor: 'admin.a' } })).not.toThrow();
    const backwards = collected(entry({ amount: '71.25', recordedAt: '2026-12-09T10:30:00Z' }), voided({ recordedAt: '2026-12-09T10:05:00Z' }));
    expect(() => expectPayment(backwards, '67.25', { entries: 2, voided: 1 }), 'newest first').toThrow();
  });

  it('refuses a malformed entry', () => {
    for (const [what, bad] of [
      ['an extra key', entry({ reason: 'x' })],
      ['a zero amount', entry({ amount: '0.00' })],
      ['an amount with one decimal', entry({ amount: '67.2' })],
      ['a collection after its recording', entry({ collectedAt: '2026-12-09T10:06:00Z' })],
      ['a non-UTC recording time', entry({ recordedAt: '2026-12-09T16:05:00+06:00' })],
      ['a blank note', entry({ note: '  ' })],
      ['an untrimmed note', entry({ note: ' x ' })],
      ['a note over 500 characters', entry({ note: 'x'.repeat(501) })],
      ['a void reason without a time', entry({ voidReason: 'mistake' })],
      ['a voider without a void', entry({ voidedBy: 'admin.a' })],
      ['a void time without a reason', entry({ voidedAt: '2026-12-09T10:20:00Z', voidedBy: 'admin.a' })],
      ['an empty actor', entry({ actor: '' })],
    ] as [string, unknown][]) {
      expect(() => expectPayment(payment({ state: 'COLLECTED', collected: (bad as { amount: string }).amount, collections: [bad] }),
        '67.25', { state: 'COLLECTED', collected: (bad as { amount: string }).amount, entries: 1 }), what).toThrow();
    }
    const gone = voided({ voidedBy: null });
    expect(() => expectPayment(payment({ collections: [gone] }), '67.25', { entries: 1, voided: 1 }), 'a removed voider is allowed').not.toThrow();
  });

  it('reads money as whole minor units', () => {
    expect(minorUnits('316.50')).toBe(31650n);
    expect(minorUnits('0.05')).toBe(5n);
    expect(() => minorUnits('316.5')).toThrow();
  });

  it('is what expectStaffOrderDetail hands the detail payment to', () => {
    expect(() => expectStaffOrderDetail(detail(), stored)).not.toThrow();
    const taken = detail({ payment: collected(entry()) });
    expect(() => expectStaffOrderDetail(taken, stored), 'a recorded collection nobody expected').toThrow();
    expect(() => expectStaffOrderDetail(taken, stored, { payment: { state: 'COLLECTED', collected: '67.25', entries: 1 } })).not.toThrow();
  });
});

describe('expectStaffOrderDetail with Ticket 39 revisions', () => {
  // `stored` holds one line of 2 at 25.00 under a 17.25 fee; one revision lowers it to 1: line 25.00, total 42.25.
  const revisedEntry = { revision: 2, at: '2026-12-08T05:20:00.000001Z', actor: 'moderator.m',
    note: 'Customer agreed by phone', changes: [{ line: 1, from: 2, to: 1 }] };
  const revisedDetail = (overrides: Record<string, unknown> = {}) => detail({
    version: 2, revision: 2, revisions: [revisedEntry],
    lines: [{ ...example.lines[0], quantity: 1, lineTotal: '25.00' }],
    summary: { items: '25.00', saving: '0.00', deliveryFee: '17.25', total: '42.25', originalTotal: '67.25' },
    payment: { ...example.payment, payable: '42.25' },
    ...overrides,
  });
  const revised = { revisions: 1, quantities: [1] };

  it('accepts the revised figures, the chain and the version one higher', () => {
    expect(expectStaffOrderDetail(revisedDetail(), stored, { revised }).revision).toBe(2);
    expect(() => expectStaffOrderDetail(revisedDetail(), stored), 'an unexpected revision').toThrow();
  });

  it('accepts an Order never revised only as revision 1 with no entries', () => {
    expect(() => expectStaffOrderDetail(detail({ revision: 2 }), stored)).toThrow();
    expect(() => expectStaffOrderDetail(detail({ revisions: [revisedEntry] }), stored)).toThrow();
  });

  it('refuses a wrong total, a wrong original, a repeated or rising change and a chain that misses the quantities', () => {
    const cases: [string, unknown][] = [
      ['a total that kept the old fee arithmetic', revisedDetail({ summary: { items: '25.00', saving: '0.00',
        deliveryFee: '17.25', total: '67.25', originalTotal: '67.25' } })],
      ['an original that moved', revisedDetail({ summary: { items: '25.00', saving: '0.00', deliveryFee: '17.25',
        total: '42.25', originalTotal: '42.25' } })],
      ['a rising change', revisedDetail({ revisions: [{ ...revisedEntry, changes: [{ line: 1, from: 2, to: 2 }] }] })],
      ['a change from a wrong quantity', revisedDetail({ revisions: [{ ...revisedEntry, changes: [{ line: 1, from: 3, to: 1 }] }] })],
      ['a revision number out of order', revisedDetail({ revisions: [{ ...revisedEntry, revision: 3 }] })],
      ['a blank note', revisedDetail({ revisions: [{ ...revisedEntry, note: '  ' }] })],
      ['an extra revision key', revisedDetail({ revisions: [{ ...revisedEntry, requestId: 'x' }] })],
      ['a version that skipped the revision', revisedDetail({ version: 1 })],
    ];
    for (const [label, body] of cases) expect(() => expectStaffOrderDetail(body, stored, { revised }), label).toThrow();
  });

  it('checks the key order: revision after version, revisions after history', () => {
    const { revision, ...rest } = revisedDetail() as Record<string, unknown>;
    expect(() => expectStaffOrderDetail({ ...rest, revision }, stored, { revised }), 'revision last').toThrow();
  });

  it('computes the oracle from the accepted snapshot and keeps the stored figures when nothing changed', () => {
    expect(revisedFigures(stored, [1])).toMatchObject({ items: '25.00', total: '42.25', originalTotal: '67.25' });
    expect(revisedFigures(stored, [2])).toMatchObject({ items: '50.00', total: '67.25' });
    expect(revisedFigures({ ...stored, lines: [{ ...stored.lines[0], unitSaving: '3.00' }] }, [1]).saving).toBe('3.00');
  });
});

describe('Ticket 43: the Cancellation Request in the staff projection', () => {
  const confirmed = example.history[1];
  const readyAt = '2026-12-08T06:00:00.000001Z';
  const entry = (status: string, at: string, actor: string, note: string | null = null) => ({ status, at, actor, note, byCustomer: false });
  const base = [example.history[0], confirmed, entry('READY_FOR_DELIVERY', readyAt, 'moderator.m'),
    entry('OUT_FOR_DELIVERY', '2026-12-08T07:00:00Z', 'dp.one')];
  const plainLine = { ...example.lines[0], requiresReview: false };
  const plainStored = (status: string): StoredOrder => ({ ...stored, status, lines: [{ ...stored.lines[0], requireValidation: false }] });
  const request = (overrides: Record<string, unknown> = {}) => ({
    reason: 'CUSTOMER_REQUEST', note: 'Customer phoned the store.', at: '2026-12-08T07:30:00Z', actor: 'moderator.m', outcome: null,
    notes: [] as unknown[], ...overrides,
  });
  const noted = (note: string, at: string) => ({ note, at, actor: 'moderator.m' });
  const out = (cancellationRequest: unknown, version: number, overrides: Record<string, unknown> = {}) => detail({
    status: 'OUT_FOR_DELIVERY', review: 'NOT_REQUIRED', version, lines: [plainLine], history: base,
    deliveryPerson: { username: 'dp.one', eligible: true }, assignments: [{ deliveryPerson: 'dp.one', at: readyAt, actor: 'moderator.m' }],
    cancellationRequest, ...overrides,
  });

  it('adds cancellationRequested after status in the queue item and cancellationRequest between assignments and guestAccess', () => {
    expect(queueItemKeys).toEqual(expect.arrayContaining(['cancellationRequested']));
    expect(staffDetailKeys).toEqual(expect.arrayContaining(['cancellationRequest']));
    expect(() => expectQueuePage(queue([item({ status: 'OUT_FOR_DELIVERY', cancellationRequested: true })]),
      { page: 0, status: 'ALL' })).not.toThrow();
    const cases: [string, unknown][] = [
      ['a missing flag', (() => { const rest: Record<string, unknown> = item(); delete rest.cancellationRequested; return rest; })()],
      ['a string flag', item({ cancellationRequested: 'false' })],
      ['a flag on a Placed Order', item({ cancellationRequested: true })],
      ['the flag out of position', { id: idA, trackingNumber: tracking, placedAt: '2026-12-08T04:42:10.123456Z',
        orderType: 'GUEST', cancellationRequested: false, status: 'PLACED', review: 'PENDING', paymentMethod: 'COD', total: '67.25' }],
    ];
    for (const [what, body] of cases) {
      expect(() => expectQueuePage(queue([body]), { page: 0, status: 'ALL' }), what).toThrow();
    }
    const misplaced = detail();
    const { cancellationRequest, ...rest } = misplaced as Record<string, unknown>;
    expect(cancellationRequest).toBeNull();
    expect(() => expectStaffOrderDetail({ cancellationRequest, ...rest }, stored), 'the request key out of position').toThrow();
  });

  it('accepts an open request with notes: version = changes + 1 + notes', () => {
    const reason = { reason: 'CUSTOMER_REQUEST' } as const;
    const body = out(request({ notes: [noted('Called the rider.', '2026-12-08T07:40:00Z')] }), 5);
    const view = expectStaffOrderDetail(body, plainStored('OUT_FOR_DELIVERY'), {
      cancellationRequest: { ...reason, note: 'Customer phoned the store.', actor: 'moderator.m', notes: ['Called the rider.'] },
    });
    expect(view.cancellationRequest?.notes).toHaveLength(1);
    expect(() => expectStaffOrderDetail(out(request(), 4), plainStored('OUT_FOR_DELIVERY'), { cancellationRequest: reason })).not.toThrow();
  });

  it('follows the status with the outcome and allows OUT to RETURNED only with a request', () => {
    const deliveredBody = detail({ status: 'DELIVERED', review: 'NOT_REQUIRED', version: 5, lines: [plainLine],
      history: [...base, entry('DELIVERED', '2026-12-08T08:00:00Z', 'dp.one')],
      deliveryPerson: { username: 'dp.one', eligible: true },
      assignments: [{ deliveryPerson: 'dp.one', at: readyAt, actor: 'moderator.m' }],
      cancellationRequest: request({ outcome: 'DELIVERED' }) });
    const asked = { reason: 'CUSTOMER_REQUEST' } as const;
    expect(() => expectStaffOrderDetail(deliveredBody, plainStored('DELIVERED'), { cancellationRequest: asked })).not.toThrow();
    const returnedFromOut = (cancellationRequest: unknown) => detail({ status: 'RETURNED', review: 'NOT_REQUIRED', version: 5,
      lines: [plainLine], history: [...base, entry('RETURNED', '2026-12-08T08:00:00Z', 'admin.a')],
      deliveryPerson: { username: 'dp.one', eligible: true },
      assignments: [{ deliveryPerson: 'dp.one', at: readyAt, actor: 'moderator.m' }], cancellationRequest });
    expect(() => expectStaffOrderDetail(returnedFromOut(request({ outcome: 'RETURNED' })), plainStored('RETURNED'),
      { cancellationRequest: asked })).not.toThrow();
    expect(() => expectStaffOrderDetail(returnedFromOut(null), plainStored('RETURNED')), 'Out to Returned without a request').toThrow();
    expect(() => expectStaffOrderDetail(returnedFromOut(request({ outcome: 'DELIVERED' })), plainStored('RETURNED'),
      { cancellationRequest: asked }), 'the outcome contradicts the status').toThrow();
  });

  it('refuses a malformed request, an unexpected one and notes out of order', () => {
    const asked = { cancellationRequest: { reason: 'CUSTOMER_REQUEST' } } as const;
    const wrongOrder = { note: 'Customer phoned the store.', reason: 'CUSTOMER_REQUEST', at: '2026-12-08T07:30:00Z', actor: 'moderator.m',
      outcome: null, notes: [] };
    const cases: [string, unknown, Record<string, unknown>][] = [
      ['a request nobody expected', out(request(), 4), {}],
      ['no request when one is expected', out(null, 3), asked],
      ['another reason', out(request({ reason: 'STORE_CAUSED' }), 4), asked],
      ['a lower-case reason', out(request({ reason: 'customer_request' }), 4), { cancellationRequest: { reason: 'customer_request' } }],
      ['a blank note', out(request({ note: ' ' }), 4), asked],
      ['a 501-character note', out(request({ note: 'a'.repeat(501) }), 4), asked],
      ['keys out of order', out(wrongOrder, 4), asked],
      ['an extra key', out(request({ refund: '0.00' }), 4), asked],
      ['a request before the pickup', out(request({ at: '2026-12-08T06:30:00Z' }), 4), asked],
      ['an open request with an outcome', out(request({ outcome: 'DELIVERED' }), 4), asked],
      ['notes newest first', out(request({ notes: [noted('b', '2026-12-08T07:50:00Z'), noted('a', '2026-12-08T07:40:00Z')] }), 6), asked],
      ['a note with an extra key', out(request({ notes: [{ ...noted('a', '2026-12-08T07:40:00Z'), id: 1 }] }), 5), asked],
      ['21 notes', out(request({ notes: Array.from({ length: 21 }, () => noted('a', '2026-12-08T07:40:00Z')) }), 25), asked],
      ['a version that skips the request', out(request(), 3), asked],
      ['a version that skips a note', out(request({ notes: [noted('a', '2026-12-08T07:40:00Z')] }), 4), asked],
    ];
    for (const [what, body, expected] of cases) {
      expect(() => expectStaffOrderDetail(body, plainStored('OUT_FOR_DELIVERY'), expected), what).toThrow();
    }
    expect(() => expectStaffOrderDetail(out(request({ notes: [noted('a', '2026-12-08T07:40:00Z')] }), 5),
      plainStored('OUT_FOR_DELIVERY'), { cancellationRequest: { reason: 'CUSTOMER_REQUEST', notes: ['b'] } }), 'other note texts').toThrow();
  });
});
