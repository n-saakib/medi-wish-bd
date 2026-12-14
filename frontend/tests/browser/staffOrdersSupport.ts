import { expect, type APIResponse, type Locator, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { errorMessages, type ApiSession, type ErrorCode } from './apiSession';
import { moneyPattern, storedOrders, trackingNumberPattern, type StoredOrder } from './checkoutSupport';
import { capturedMessages, type CapturedFile } from './notificationStatus';
import {
  detailDeliveryKeys, detailSummaryKeys, expectSame, forbiddenOrderKeys, orderSnapshot, revisedFigures,
  type OrderSnapshot, type RevisedFigures,
} from './orderHistorySupport';
import { lowerUuid } from './storefrontSupport';
import type { Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 34 (staff Order review and confirmation) end-to-end helpers, widened by Ticket 42 (COD collections: the
 * Cash to record tab, the `collection=DUE` query and the detail's `payment` object of its plan C4): the test-owned contract of plan §4 and §7, pure
 * checks of the queue page and the staff detail, an API client over an `ApiSession`, SQL readers scoped by Tracking
 * Number, request matchers for `holdNext` and `loseFirstResponse`, and the page objects of `/staff/orders` and
 * `/staff/orders/{orderId}`. Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: assertion and error messages name the step or the key, never a value. Comparisons of recipients, lines and
 * stored snapshots are boolean (`expectSame`); Playwright's own locator failures may still show synthetic values.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The API routes (plan §4.1) and the pages (plan §7.1); every path carries the Order UUID, never a Tracking Number. */
export const staffOrderRoutes = {
  queue: '/api/staff/orders',
  detail: (orderId: string) => `/api/staff/orders/${orderId}`,
  confirm: (orderId: string) => `/api/staff/orders/${orderId}/confirm`,
  /** Ticket 37 review commands (§4.1). */
  approve: (orderId: string) => `/api/staff/orders/${orderId}/approve`,
  reject: (orderId: string) => `/api/staff/orders/${orderId}/reject`,
  queuePage: '/staff/orders',
  detailPage: (orderId: string) => `/staff/orders/${orderId}`,
} as const;

/** The fixed queue page size (D10). */
export const staffQueuePageSize = 20;

/**
 * The fulfillment statuses a queue item, a detail and a history entry may carry: Ticket 34's two, `CANCELLED`
 * (Ticket 37 D13: a rejection cancels the whole Order), Ticket 40's `READY_FOR_DELIVERY` and `OUT_FOR_DELIVERY`
 * (Ticket 40 D1) and Ticket 41's `FAILED_DELIVERY`, `DELIVERED` and `RETURNED` (Ticket 41 D1). Not the queue filters:
 * `?status=CANCELLED`, `?status=OUT_FOR_DELIVERY`, `?status=DELIVERED` and `?status=RETURNED` stay invalid.
 */
export const staffOrderStatuses = [
  'PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'DELIVERED', 'RETURNED', 'CANCELLED',
] as const;
export type StaffOrderStatus = typeof staffOrderStatuses[number];
/**
 * The `status` values the queue accepts: Ticket 34's two, Ticket 40's Ready tab (Ticket 40 plan 10.2, D19) and Ticket
 * 41's Failed delivery tab (Ticket 41 D18).
 */
export const queueStatusFilters = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY'] as const;
export type QueueStatusFilter = typeof queueStatusFilters[number];
/**
 * The queue tabs (Ticket 37 V5, Ticket 40 10.2): a status filter, `REVIEW` (`?review=PENDING`, the Pending Approval
 * queue), Ticket 42's `CASH_TO_RECORD` (`?collection=DUE`: Delivered Orders with no active collection, oldest first),
 * Ticket 52's `MESSAGES` (`?messages=FAILED`, Orders with a failed customer message), Ticket 35's `REFUNDS`
 * (`?refund=PENDING`, Orders with a refund request waiting for a decision, longest-waiting request first), Ticket 36's
 * `REFUNDS_TO_SEND` (`?refund=APPROVED`, Orders with an approved refund not yet recorded, oldest approval first) or `ALL` (no
 * key). Split from
 * `staffOrderStatuses`, so a test can never ask for a `CANCELLED` tab.
 */
export const queueFilters = [
  'PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY', 'REVIEW', 'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES', 'ALL',
] as const;
export type QueueFilter = typeof queueFilters[number];
/** The derived Manual Order Review states (Ticket 37 D2, D13). */
export const reviewStates = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type ReviewState = typeof reviewStates[number];
/** The recorded review decisions of a detail's `reviews` entries (Ticket 37 D4). */
export const reviewDecisions = ['APPROVED', 'REJECTED'] as const;
export type ReviewDecision = typeof reviewDecisions[number];
/** The longest rejection reason in UTF-16 code units (Ticket 37 D10). */
export const reasonMaxLength = 500;
export const orderTypes = ['GUEST', 'ACCOUNT'] as const;
export type OrderType = typeof orderTypes[number];

/**
 * The English `staffOrders` strings of plan §7.2–7.3 and §13 as the specs read them, with Ticket 37's Review tab,
 * review chips, `Cancelled` status and history entries (Ticket 37 plan §7.1, §7.2, §7.4), Ticket 40's Ready tab
 * and status chips (Ticket 40 plan 10.2, C15) and Ticket 41's Failed delivery tab, three statuses and caption
 * (Ticket 41 plan 10.2). Ticket 40's caption and empty texts are not worded by its plan; the
 * values here are the test-first proposal T3 aligns with (docs/ticket-40-e2e.md, Deviations).
 */
export const staffOrdersCopy = {
  /** The `/staff` link and the queue heading. */
  ordersLink: 'Orders',
  title: 'Orders',
  /**
   * In page order (Ticket 37 §7.4: Review between Placed and Confirmed; Ticket 41 10.2: Failed delivery after Ready;
   * Ticket 42 §8.1: Cash to record after Failed delivery; Ticket 52: Failed messages just before All).
   */
  tabs: {
    PLACED: 'Placed', REVIEW: 'Review', CONFIRMED: 'Confirmed', READY_FOR_DELIVERY: 'Ready',
    FAILED_DELIVERY: 'Failed delivery', CASH_TO_RECORD: 'Cash to record', REFUNDS: 'Refunds', REFUNDS_TO_SEND: 'Refunds to send',
    MESSAGES: 'Failed messages',
    ALL: 'All',
  },
  /**
   * `staffOrders.caption.REVIEW` (Ticket 37 §7.1) and Ticket 40's `staffOrders.caption.READY_FOR_DELIVERY` (newest
   * first, 10.2); the other tabs' captions are Ticket 34's and not pinned.
   */
  caption: {
    REVIEW: 'Orders waiting for review, oldest first', READY_FOR_DELIVERY: 'Orders ready for delivery, newest first',
    /** Ticket 41 10.2: oldest first, like Placed and Review. */
    FAILED_DELIVERY: 'Orders whose delivery failed, oldest order first',
    /** Ticket 42 §8.1: oldest first, like Placed and Review. */
    CASH_TO_RECORD: 'Delivered orders with no cash collection recorded, oldest order first',
    /**
     * Ticket 35 (implementation plan 8.3): the Refunds tab has its own caption. The plan does not word it, so this is the
     * test-first proposal T3 aligns with (docs/ticket-35-e2e.md, Deviations); specs do not pin it.
     */
    REFUNDS: 'Orders with a refund request to review, longest-waiting request first',
    /** Ticket 36 (implementation plan 8.3): oldest approval first. */
    REFUNDS_TO_SEND: 'Orders with an approved refund not yet recorded, oldest approval first',
    /** Ticket 52 (plan 7.1): the Failed messages tab. */
    MESSAGES: 'Orders with a customer message to follow up, newest first',
  },
  columns: ['Order', 'Type', 'Status', 'Review', 'Payment', 'Total'],
  status: {
    PLACED: 'Placed', CONFIRMED: 'Confirmed', READY_FOR_DELIVERY: 'Ready for delivery', OUT_FOR_DELIVERY: 'Out for delivery',
    FAILED_DELIVERY: 'Failed delivery', DELIVERED: 'Delivered', RETURNED: 'Returned', CANCELLED: 'Cancelled',
  },
  /** The queue's Review column; the detail shows no chip for `NOT_REQUIRED` (Ticket 37 §7.2). */
  review: { PENDING: 'Review pending', NOT_REQUIRED: 'Not needed', APPROVED: 'Approved', REJECTED: 'Rejected' },
  type: { GUEST: 'Guest', ACCOUNT: 'Account' },
  cashOnDelivery: 'Cash on Delivery',
  showing: (from: number, to: number, total: number) => `Showing ${from}–${to} of ${total}`,
  previous: 'Previous',
  next: 'Next',
  empty: {
    PLACED: 'No placed orders.', CONFIRMED: 'No confirmed orders.', REVIEW: 'No orders waiting for review.',
    READY_FOR_DELIVERY: 'No orders ready for delivery.', FAILED_DELIVERY: 'No failed deliveries.',
    CASH_TO_RECORD: 'No delivered orders are waiting for a cash record.',
    /** Ticket 35: a test-first proposal, like the Refunds caption. */
    REFUNDS: 'No refund requests are waiting for a decision.', MESSAGES: 'No failed customer messages.',
    /** Ticket 36: the plan does not word it exactly (the implementer's choice); specs do not pin it. */
    REFUNDS_TO_SEND: 'No approved refunds are waiting to be recorded.',
    ALL: 'No orders yet.',
  },
  retry: 'Try again',
  meta: (time: string) => `Placed ${time} · Cash on Delivery`,
  confirm: 'Confirm order',
  dialogTitle: 'Confirm this order?',
  dialogBody: 'You have checked that every product can be supplied and that the payment arrangement is in order. '
    + 'Cash on Delivery stays uncollected until delivery.',
  cancel: 'Cancel',
  requiresReview: 'Requires review',
  items: 'Items',
  saving: 'Saving',
  delivery: 'Delivery',
  total: 'Total',
  deliveryDetails: 'Delivery details',
  payment: 'Payment',
  /** The Payment disclosure's chip (Ticket 42 §8.1); Ticket 34's "Cash on Delivery · not collected" is retired. */
  paymentState: 'COD · not collected',
  paymentStateCollected: 'COD · collected',
  history: 'History',
  placedEntry: (time: string) => `Placed · ${time}`,
  confirmedEntry: (time: string, username: string) => `Confirmed · ${time} · ${username}`,
  /** Ticket 37 History lines (`staffOrders.historyEntry.*`); a rejection's reason follows on the next line. */
  approvedEntry: (time: string, username: string) => `Approved · ${time} · ${username}`,
  rejectedEntry: (time: string, username: string) => `Rejected · ${time} · ${username}`,
  cancelledEntry: (time: string, username: string) => `Cancelled · ${time} · ${username}`,
  /** `staffOrders.confirmed`, the polite live region after a `200`. */
  confirmed: 'Order confirmed.',
  /** `staffOrders.stale`, the neutral alert after any `409`. */
  stale: 'This order changed after you opened it. The latest version is shown.',
  /** `staffOrders.confirmWentThrough`, after a lost answer when the reload shows the signed-in user's confirmation. */
  confirmWentThrough: 'Your confirmation went through.',
  notFound: 'This order can\'t be found.',
  /** The confirmation email subject (plan §13 OQ1); the placement subject is a prefix of it. */
  confirmationSubject: (trackingNumber: string) => `Your Medi Wish order ${trackingNumber} is confirmed`,
} as const;

/** The queue's Payment cell: the design shows `COD` and plan §7.2 names the method, so either text passes. */
export const paymentCellText = /^\s*(Cash on Delivery|COD)\s*$/;

export const queuePageKeys = ['items', 'page', 'size', 'totalItems'];
/** Ticket 43 (impl plan 4.2): `cancellationRequested` joins the queue item, right after `status`. */
export const queueItemKeys = [
  'cancellationRequested', 'id', 'orderType', 'paymentMethod', 'placedAt', 'review', 'status', 'total', 'trackingNumber',
];
/** Ticket 43 (impl plan 4.2): `cancellationRequest` joins the staff detail, between `assignments` and `guestAccess`. */
export const staffDetailKeys = [
  'assignments', 'cancellationRequest', 'delivery', 'deliveryPerson', 'guestAccess', 'history', 'id', 'lines', 'orderType', 'payment',
  'placedAt', 'review', 'reviews', 'revision', 'revisions', 'status', 'summary', 'trackingNumber', 'version',
];
/** Ticket 39 (plan 4.2, C6): `line`, `originalQuantity` and `originalLineTotal` join the staff line. */
export const staffLineKeys = [
  'genericName', 'line', 'lineTotal', 'name', 'originalLineTotal', 'originalQuantity', 'quantity', 'requiresReview',
  'saleUnit', 'unitPrice',
];
/** Ticket 39 (plan 4.2): one `revisions` entry and one of its `changes`. */
export const revisionEntryKeys = ['actor', 'at', 'changes', 'note', 'revision'];
export const revisionChangeKeys = ['from', 'line', 'to'];
export { revisedFigures, type RevisedFigures };
/** Ticket 39 (D12): an Order holds at most 20 revisions, so `revision` is 1..21. */
export const maxRevisions = 20;
export const staffSummaryKeys = detailSummaryKeys;
export const staffDeliveryKeys = detailDeliveryKeys;
/**
 * Ticket 35 (implementation plan A7): the keys that follow `collections` in the staff `payment`, in order. Every staff
 * `payment` carries them (E2E plan section 12, first bullet; section 13 step 1), so earlier tickets' staff-detail checks
 * stay red until the feature lands (docs/ticket-35-e2e.md).
 */
export const refundPaymentKeyOrder = ['refunded', 'openRefund', 'refundable', 'minApproval', 'ownOrder', 'refunds'];
/** Tickets 42 and 35: the key order of `payment`, and of one `collections` entry (oldest first). */
export const paymentKeyOrder = ['method', 'state', 'payable', 'collected', 'excess', 'collections', ...refundPaymentKeyOrder];
/** The detail's `payment` keys; the order is checked by `expectPayment`, these are sorted. */
export const paymentKeys = [...paymentKeyOrder].sort();
export const collectionEntryKeyOrder = [
  'amount', 'collectedAt', 'recordedAt', 'actor', 'note', 'voidedAt', 'voidedBy', 'voidReason',
];
export const collectionEntryKeys = [...collectionEntryKeyOrder].sort();
/**
 * Ticket 41 (§4.3, D11): `note` follows `actor`; a string on a `FAILED_DELIVERY` entry. Ticket 38 (§4.4): `byCustomer`
 * is true only on a self-service `CANCELLED` entry (then `actor` and `note` are null); a staff support `CANCELLED`
 * entry carries the reason in `note`; a Ticket 37 rejection's `CANCELLED` entry keeps a null note.
 */
export const historyEntryKeys = ['actor', 'at', 'byCustomer', 'note', 'status'];
/** One `reviews` entry of the detail (Ticket 37 §4.3, D13). */
export const reviewEntryKeys = ['actor', 'at', 'contentsRevision', 'decision', 'reason'];
/** Ticket 40 (§4.3, D19): the detail's `deliveryPerson` when assigned, and one `assignments` entry. */
export const deliveryPersonKeys = ['eligible', 'username'];
export const assignmentEntryKeys = ['actor', 'at', 'deliveryPerson'];
/** The statuses that hold an assignee (Ticket 40 `ck_orders_assignee`, widened by Ticket 41 D9). */
export const assignedStatuses: readonly StaffOrderStatus[] = [
  'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'DELIVERED', 'RETURNED',
];

/**
 * Keys that never leave the server in the staff projection (D3), at any depth: Ticket 33's `forbiddenOrderKeys`
 * without `genericName` (a review input staff see, §4.3), plus profile, address-book and guest credential fields.
 */
export const forbiddenStaffOrderKeys = [...new Set([
  ...forbiddenOrderKeys.filter((key) => key !== 'genericName'),
  'email', 'addresses', 'dateOfBirth', 'fullName', 'accountState', 'profileVersion', 'customerUserId', 'customerId',
  'userId', 'guestPasswordVerifier', 'guestPassword', 'guestBindingHash', 'bindingHash', 'verifier', 'hasVerifier',
])];

export type QueueItem = {
  id: string; trackingNumber: string; placedAt: string; orderType: OrderType; status: StaffOrderStatus;
  /** Ticket 43: true only while a Cancellation Request is open (Out or Failed, no outcome yet). */
  cancellationRequested: boolean;
  review: ReviewState; paymentMethod: 'COD'; total: string;
};
export type QueuePage = { items: QueueItem[]; page: number; size: number; totalItems: number };
export type StaffLine = {
  line: number; name: string; genericName: string | null; saleUnit: string; quantity: number; originalQuantity: number;
  unitPrice: string; lineTotal: string; originalLineTotal: string; requiresReview: boolean;
};
/** Ticket 39 (plan 4.2): one revision, oldest first in `revisions`; `revision` is the number the Order reached. */
export type RevisionChange = { line: number; from: number; to: number };
export type RevisionEntry = { revision: number; at: string; actor: string | null; note: string; changes: RevisionChange[] };
export type HistoryEntry = {
  status: StaffOrderStatus; at: string; actor: string | null; note: string | null; byCustomer: boolean;
};
export type ReviewEntry = {
  decision: ReviewDecision; contentsRevision: number; at: string; actor: string | null; reason: string | null;
};
/** Ticket 40 (§4.3): an assignment entry; `deliveryPerson` and `actor` are usernames, null for a deleted user. */
export type AssignmentEntry = { deliveryPerson: string | null; at: string; actor: string | null };
/** Ticket 42 (C4, D12): `COLLECTED` exactly when one entry is active. */
export type PaymentState = 'NOT_COLLECTED' | 'COLLECTED';
export type CollectionEntry = {
  amount: string; collectedAt: string; recordedAt: string; actor: string | null; note: string | null;
  voidedAt: string | null; voidedBy: string | null; voidReason: string | null;
};
export type StaffPayment = {
  method: 'COD'; state: PaymentState; payable: string; collected: string; excess: string; collections: CollectionEntry[];
  /** Ticket 35 (A7): always present; checked by `PaymentExpectation.refund` or its no-request default. */
  refunded?: string; openRefund?: string; refundable?: string; minApproval?: string | null; ownOrder?: boolean;
  refunds?: unknown[];
};
/** Ticket 43 (impl plan 4.2): the reasons a Cancellation Request records (OQ1). */
export const cancellationReasons = ['CUSTOMER_REQUEST', 'STORE_CAUSED'] as const;
export type CancellationReason = (typeof cancellationReasons)[number];
/** Ticket 43: the key order of `cancellationRequest` and of one of its `notes`. */
export const cancellationRequestKeyOrder = ['reason', 'note', 'at', 'actor', 'outcome', 'notes'];
export const coordinationNoteKeyOrder = ['note', 'at', 'actor'];
/** Ticket 43: at most 20 coordination notes per request (D19). */
export const maxCoordinationNotes = 20;
export type CoordinationNote = { note: string; at: string; actor: string | null };
/** Ticket 43: `outcome` is null while the request is open, then the real outcome. */
export type CancellationRequestView = {
  reason: CancellationReason; note: string; at: string; actor: string | null; outcome: 'DELIVERED' | 'RETURNED' | null;
  notes: CoordinationNote[];
};
export type StaffOrderDetail = {
  id: string; trackingNumber: string; version: number; revision: number; orderType: OrderType; status: StaffOrderStatus;
  review: ReviewState; payment: StaffPayment; placedAt: string; lines: StaffLine[];
  summary: { items: string; saving: string; deliveryFee: string; total: string; originalTotal: string };
  delivery: { recipientName: string; mobile: string; addressLine: string; city: string };
  history: HistoryEntry[];
  /** Ticket 39: revisions, oldest first; `[]` for an Order never revised (0..20). */
  revisions: RevisionEntry[];
  /** Ticket 37: recorded decisions, oldest first; `[]` when none. */
  reviews: ReviewEntry[];
  /** Ticket 40 (D19): null until assigned; `eligible` is evaluated at read time. */
  deliveryPerson: { username: string; eligible: boolean } | null;
  /** Ticket 40 (D19): every assignment, oldest first; `[]` before Mark ready. */
  assignments: AssignmentEntry[];
  /** Ticket 43 (impl plan 4.2): null until a Cancellation Request is recorded; one per Order, ever. */
  cancellationRequest: CancellationRequestView | null;
  /** Ticket 45 (D9): null for an account Order, exactly `{credentialVersion}` for a guest Order. */
  guestAccess: { credentialVersion: number } | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Every object key at any depth of `value`. */
function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)]);
}

function expectKeys(value: unknown, keys: string[], what: string): void {
  expect(isObject(value), `${what} is a JSON object`).toBe(true);
  expect(Object.keys(value as object).sort(), `${what} keys`).toEqual(keys);
}

function expectNoForbiddenKeys(body: unknown): void {
  // Ticket 40's `deliveryPerson` is exactly `{username, eligible}` (checked by `expectStaffOrderDetail`); its staff
  // username is the one allowed `username` key, so it is left out of this scan.
  const scanned = isObject(body) && 'deliveryPerson' in body ? { ...body, deliveryPerson: null } : body;
  const found = keysDeep(scanned).filter((key) => forbiddenStaffOrderKeys.includes(key));
  expect(found, 'no internal Order or profile field').toEqual([]);
}

/** An ISO-8601 UTC instant (`Z`), as plan §4.1 fixes. */
export function expectInstant(value: unknown, what: string): void {
  expect(typeof value === 'string' && value.length <= 40 && /Z$/.test(value) && !Number.isNaN(Date.parse(value)),
    `${what} is a UTC instant`).toBe(true);
}

/**
 * Asserts a queue body of plan §4.2 and returns it typed: exact keys, `page`, `size: 20`, the item count a consistent
 * count and page give (`min(20, totalItems − page × 20)`, so a page past the end is empty), each item with exact keys,
 * a lower-case UUID, a Tracking Number, known enums, `COD`, a UTC instant and a money total; for a status tab every
 * item has that status, and for the Review tab (Ticket 37 D12, Ticket 40 D6) every item is `PLACED`, `CONFIRMED` or
 * `READY_FOR_DELIVERY` with review `PENDING`. Sort (D10): Placed and Review `placedAt` ascending with ids ascending on
 * equal `placedAt` strings; Confirmed, Ready (Ticket 40 10.2), Failed messages (Ticket 52, any status) and All
 * descending with ids descending. Instants are compared as times (`Instant.toString` prints 0, 3 or 6 fraction
 * digits), ids only on equal strings; Failed delivery (Ticket 41 D18) sorts like Placed. Ticket 42's Cash to record
 * tab lists only `DELIVERED` Orders, oldest `placedAt` first like Placed (no item carries a payment state; the API's
 * `NOT EXISTS` is checked by the specs, which read the detail). Ticket 35's Refunds tab lists Orders of any status in
 * the order of their pending request (not an item field), so only the shared item checks apply to it. No internal key. Pure.
 */
export function expectQueuePage(body: unknown, options: { page: number; status: QueueFilter }): QueuePage {
  expectKeys(body, queuePageKeys, 'queue page');
  const view = body as QueuePage;
  expect(view.page, 'page').toBe(options.page);
  expect(view.size, 'size').toBe(staffQueuePageSize);
  expect(Number.isInteger(view.totalItems) && view.totalItems >= 0, 'totalItems').toBe(true);
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  const expectedCount = Math.max(0, Math.min(staffQueuePageSize, view.totalItems - view.page * staffQueuePageSize));
  expect(view.items.length, 'the item count of this page of totalItems').toBe(expectedCount);
  const ascending = options.status === 'PLACED' || options.status === 'REVIEW' || options.status === 'FAILED_DELIVERY'
    || options.status === 'CASH_TO_RECORD';
  for (const [index, item] of view.items.entries()) {
    expectKeys(item, queueItemKeys, `item ${index}`);
    expect(Object.keys(item).indexOf('cancellationRequested'), `item ${index}: cancellationRequested follows status`)
      .toBe(Object.keys(item).indexOf('status') + 1);
    expect(typeof item.cancellationRequested, `item ${index} cancellationRequested is a boolean`).toBe('boolean');
    if (item.cancellationRequested) {
      expect(['OUT_FOR_DELIVERY', 'FAILED_DELIVERY'].includes(item.status),
        `item ${index} flags a request only while Out or Failed`).toBe(true);
    }
    expect(lowerUuid.test(item.id), `item ${index} id is a lower-case UUID`).toBe(true);
    expect(trackingNumberPattern.test(item.trackingNumber), `item ${index} Tracking Number format`).toBe(true);
    expectInstant(item.placedAt, `item ${index} placedAt`);
    expect(orderTypes.includes(item.orderType), `item ${index} orderType`).toBe(true);
    expect(staffOrderStatuses.includes(item.status), `item ${index} status`).toBe(true);
    expect(reviewStates.includes(item.review), `item ${index} review`).toBe(true);
    if (options.status === 'REVIEW') {
      expect(reviewableStatuses.includes(item.status), `item ${index} is Placed, Confirmed or Ready for delivery`)
        .toBe(true);
      expect(item.review, `item ${index} waits for review`).toBe('PENDING');
    } else if (options.status === 'CASH_TO_RECORD') {
      expect(item.status, `item ${index} is Delivered`).toBe('DELIVERED');
    } else if (options.status !== 'ALL' && options.status !== 'MESSAGES' && options.status !== 'REFUNDS'
      && options.status !== 'REFUNDS_TO_SEND') {
      // The Failed messages (Ticket 52) and Refunds (Ticket 35) tabs list any Order status: the filter is the messages or
      // the pending request, not the status.
      expect(item.status, `item ${index} has the tab's status`).toBe(options.status);
    }
    expect(item.paymentMethod, `item ${index} paymentMethod`).toBe('COD');
    expect(moneyPattern.test(item.total), `item ${index} total is a money string`).toBe(true);
    // The Refunds tab sorts by the pending request's time and Refunds to send by the approval's time, which an item does
    // not carry (Ticket 35 D17, Ticket 36 8.3).
    if (index === 0 || options.status === 'REFUNDS' || options.status === 'REFUNDS_TO_SEND') continue;
    const previous = view.items[index - 1];
    const [before, after] = [Date.parse(previous.placedAt), Date.parse(item.placedAt)];
    expect(ascending ? before <= after : before >= after, `item ${index} placedAt follows item ${index - 1}`).toBe(true);
    if (previous.placedAt === item.placedAt) {
      expect(ascending ? previous.id < item.id : previous.id > item.id, `equal placedAt: item ${index} id order`)
        .toBe(true);
    }
  }
  expectNoForbiddenKeys(body);
  return view;
}

/**
 * The statuses in which a pending review is listed and decided: Ticket 37 D5's `PLACED` and `CONFIRMED`, widened by
 * Ticket 40 D6 to `READY_FOR_DELIVERY` (approve and reject stay allowed until pickup).
 */
export const reviewableStatuses: readonly StaffOrderStatus[] = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY'];

/**
 * The status changes an Order may make (Ticket 41 D1 on top of Tickets 34, 37 and 40): a cancellation only before
 * pickup, a retry (Failed to Out) any number of times, Delivered and Returned final.
 */
const nextStatuses: Record<StaffOrderStatus, readonly StaffOrderStatus[]> = {
  PLACED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['READY_FOR_DELIVERY', 'CANCELLED'],
  READY_FOR_DELIVERY: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  // Ticket 43 (D7): OUT to RETURNED only with a Cancellation Request (checked beside the transitions).
  OUT_FOR_DELIVERY: ['DELIVERED', 'FAILED_DELIVERY', 'RETURNED'],
  FAILED_DELIVERY: ['OUT_FOR_DELIVERY', 'RETURNED'],
  DELIVERED: [],
  RETURNED: [],
  CANCELLED: [],
};

/** What `expectStaffOrderDetail` pins beyond the stored snapshot. */
export type DetailExpectation = {
  id?: string; placedAt?: string;
  /**
   * The expected review state (Ticket 37). Default: Ticket 34's derivation for an Order nobody reviewed, `PENDING`
   * when a stored line needs validation, else `NOT_REQUIRED`.
   */
  review?: ReviewState;
  /**
   * The expected `version`, read by the caller from SQL `orders.version` (`orderVersion`) at the same moment, because
   * an approval and a contents revision bump it without a transition (Ticket 37 D6, P2). Default: one per
   * confirmation, Mark ready and pickup, one per reassignment (`assignments.length − 1`, Ticket 40 K9), one per review
   * decision (a rejection's cancellation shares its decision's bump), exact while no contents revision was seeded.
   */
  version?: number;
  /**
   * The expected `payment` (Ticket 42). Default: nothing collected and no entries, as `expectPayment` checks it;
   * a spec that recorded or voided a collection passes what it expects.
   */
  payment?: PaymentExpectation;
  /**
   * Ticket 39: the Order was revised `revisions` times and its lines now hold `quantities` (one per stored line, in
   * line order; each at most the placed quantity). Default: never revised, so the current figures are the stored ones.
   * The chain of `revisions` must lead from the placed quantities to `quantities`.
   */
  revised?: { revisions: number; quantities: number[] };
  /**
   * Ticket 43: the Cancellation Request the detail must carry. Default: none (`null`). `outcome` defaults to the one the
   * status implies (`DELIVERED`, `RETURNED`, else open); `notes` is the exact coordination notes expected (default: any
   * number from 0 to 20, each checked for shape); `note` and `actor` pin the request's own note and username.
   */
  cancellationRequest?: {
    reason: CancellationReason; note?: string; actor?: string; notes?: string[];
  };
};

/**
 * Java `String.strip()`'s whitespace (`Character.isWhitespace`): Unicode space separators except the no-break ones
 * (U+00A0, U+2007, U+202F), plus tab, line feed, U+000B, form feed, carriage return and U+001C–U+001F (D10).
 */
const javaWhitespace = '\\t\\n\\u000B\\f\\r\\u001C-\\u001F \\u1680\\u2000-\\u2006\\u2008-\\u200A\\u2028\\u2029\\u205F\\u3000';
const javaStripPattern = new RegExp(`^[${javaWhitespace}]+|[${javaWhitespace}]+$`, 'g');

/** `text` as Java `strip()` returns it: a leading or trailing U+00A0 or U+202F is kept. Pure. */
export function javaStrip(text: string): string {
  return text.replace(javaStripPattern, '');
}

function isReviewEntry(value: unknown): boolean {
  if (!isObject(value) || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(reviewEntryKeys)) return false;
  const entry = value as ReviewEntry;
  const reasonValid = entry.decision === 'APPROVED' ? entry.reason === null
    : typeof entry.reason === 'string' && javaStrip(entry.reason) !== '' && entry.reason.length <= reasonMaxLength;
  return reviewDecisions.includes(entry.decision) && Number.isInteger(entry.contentsRevision)
    && entry.contentsRevision >= 1 && (entry.actor === null || (typeof entry.actor === 'string' && entry.actor !== ''))
    && reasonValid;
}

/**
 * Asserts a staff detail body of plan §4.3 (Ticket 37 §4.3 adds `reviews`, Ticket 40 §4.3 adds `deliveryPerson` and
 * `assignments`, checked by `expectAssignments`) against the database snapshot `stored`
 * and returns it typed: exact keys at every level; the stored Tracking Number, status, lines (with `genericName` and
 * `requiresReview` from `requireValidation`), totals and delivery snapshot; `orderType` from the stored customer;
 * `review` as `expected.review` (default: derived from the lines, for an Order nobody reviewed), `NOT_REQUIRED`
 * exactly when no stored line needs validation and then no `reviews`; `reviews` oldest first, each with exact keys, a
 * known decision, a revision from 1, a UTC instant not before the placement, and a reason only on a rejection (1–500
 * UTF-16 code units, not blank); `REJECTED` exactly when a rejection is recorded, which is then the last entry and
 * matches the `CANCELLED` history entry's time and actor (Ticket 37 D8); `APPROVED` only with an approval and no
 * rejection; Ticket 42's `payment` as `expectPayment` checks it (default: nothing collected, no entries; its `payable` is
 * `summary.total`); a history that starts with the placement (`actor` null, `at` =
 * `placedAt`), then the transitions of `nextStatuses` (Ticket 41: Out, Failed and retries, Delivered or Returned
 * final; a `note` exactly on a Failed entry), as the status says; `version` as
 * `expected.version` (default in `DetailExpectation`); and `guestAccess` (Ticket 45): null for an account Order,
 * exactly `{credentialVersion}` (integer from 1) for a guest Order. No internal key. Pure.
 */
export function expectStaffOrderDetail(body: unknown, stored: StoredOrder,
  expected: DetailExpectation = {}): StaffOrderDetail {
  expectKeys(body, staffDetailKeys, 'staff Order detail');
  const order = Object.keys(body as object);
  expect(order.indexOf('revision'), 'revision follows version').toBe(order.indexOf('version') + 1);
  expect(order.indexOf('revisions'), 'revisions follows history').toBe(order.indexOf('history') + 1);
  expect(order.indexOf('cancellationRequest'), 'cancellationRequest follows assignments')
    .toBe(order.indexOf('assignments') + 1);
  expect(order.indexOf('guestAccess'), 'guestAccess follows cancellationRequest').toBe(order.indexOf('cancellationRequest') + 1);
  const detail = body as StaffOrderDetail;
  expect(lowerUuid.test(detail.id), 'id is a lower-case UUID').toBe(true);
  if (expected.id !== undefined) expect(detail.id === expected.id, 'the expected Order id').toBe(true);
  expect(detail.trackingNumber === stored.trackingNumber, 'the stored Tracking Number').toBe(true);
  expect(staffOrderStatuses.includes(detail.status), 'status is known').toBe(true);
  expect(detail.status, 'status is the stored status').toBe(stored.status);
  expect(detail.orderType, 'orderType follows the stored customer').toBe(stored.customerUsername === null ? 'GUEST' : 'ACCOUNT');
  if (detail.orderType === 'GUEST') {
    expectKeys(detail.guestAccess, ['credentialVersion'], 'guestAccess');
    expect(Number.isInteger(detail.guestAccess!.credentialVersion) && detail.guestAccess!.credentialVersion >= 1,
      'guestAccess.credentialVersion is an integer from 1').toBe(true);
  } else {
    expect(detail.guestAccess, 'an account Order has no guestAccess').toBeNull();
  }
  const flagged = stored.lines.some((line) => line.requireValidation);
  expect(reviewStates.includes(detail.review), 'review is known').toBe(true);
  expect(detail.review, 'review is the expected state')
    .toBe(expected.review ?? (flagged ? 'PENDING' : 'NOT_REQUIRED'));
  expect(detail.review === 'NOT_REQUIRED', 'review is NOT_REQUIRED exactly when no stored line needs it').toBe(!flagged);
  expectPayment(detail.payment, detail.summary.total, expected.payment);
  expectInstant(detail.placedAt, 'placedAt');
  if (expected.placedAt !== undefined) expect(detail.placedAt, 'placedAt').toBe(expected.placedAt);

  const revised = expected.revised ?? { revisions: 0, quantities: stored.lines.map((line) => line.quantity) };
  const figures = revisedFigures(stored, revised.quantities);
  expect(Array.isArray(detail.lines), 'lines is an array').toBe(true);
  expect(detail.lines.length, 'one line per stored line').toBe(stored.lines.length);
  for (const [index, line] of detail.lines.entries()) {
    expectKeys(line, staffLineKeys, `line ${index}`);
    const snapshot = stored.lines[index];
    expectSame(line, {
      line: snapshot.lineNumber, name: snapshot.name, genericName: snapshot.genericName, saleUnit: snapshot.saleUnit,
      quantity: revised.quantities[index], originalQuantity: snapshot.quantity, unitPrice: snapshot.unitPrice,
      lineTotal: figures.lineTotals[index], originalLineTotal: snapshot.lineTotal, requiresReview: snapshot.requireValidation,
    }, `line ${index} is the stored snapshot at the current quantity`);
  }
  expectKeys(detail.summary, staffSummaryKeys, 'summary');
  expect(detail.summary, 'summary is the revised totals').toEqual({
    items: figures.items, saving: figures.saving, deliveryFee: figures.deliveryFee, total: figures.total,
    originalTotal: figures.originalTotal,
  });
  expectKeys(detail.delivery, staffDeliveryKeys, 'delivery');
  expectSame(detail.delivery, {
    recipientName: stored.recipientName, mobile: stored.mobile, addressLine: stored.addressLine, city: stored.city,
  }, 'delivery is the stored snapshot');

  expect(Array.isArray(detail.history) && detail.history.length > 0, 'history has the placement').toBe(true);
  for (const [index, entry] of detail.history.entries()) {
    expectKeys(entry, historyEntryKeys, `history ${index}`);
    expect(staffOrderStatuses.includes(entry.status), `history ${index} status is known`).toBe(true);
    expectInstant(entry.at, `history ${index} at`);
    expect(entry.actor === null || (typeof entry.actor === 'string' && entry.actor.length > 0), `history ${index} actor`)
      .toBe(true);
    expect(typeof entry.byCustomer, `history ${index} byCustomer is a boolean`).toBe('boolean');
    // Ticket 38 §4.4: a self-service cancellation has no actor and no note.
    if (entry.byCustomer) {
      expect(entry.status === 'CANCELLED' && entry.actor === null && entry.note === null,
        `history ${index} by the customer is a CANCELLED entry without actor or note`).toBe(true);
    }
    // Ticket 41 D11: a note exactly on a Failed delivery entry, 1-500 UTF-16 units, not blank. Ticket 38 §4.4: a staff
    // support cancellation carries its reason the same way (checked against the reviews below).
    if (entry.status === 'FAILED_DELIVERY' || (entry.status === 'CANCELLED' && entry.note !== null)) {
      expect(typeof entry.note === 'string' && entry.note.trim() !== '' && entry.note.length <= 500,
        `history ${index} carries a note of 1-500 characters`).toBe(true);
    } else {
      expect(entry.note, `history ${index} carries no note`).toBeNull();
    }
  }
  expect(detail.history[0], 'the placement entry')
    .toEqual({ status: 'PLACED', at: detail.placedAt, actor: null, note: null, byCustomer: false });
  const transitions = detail.history.slice(1);
  const statuses = transitions.map((entry) => entry.status);
  let at: StaffOrderStatus = 'PLACED';
  for (const [index, status] of statuses.entries()) {
    expect(nextStatuses[at].includes(status), `transition ${index} (${at} to ${status}) is allowed`).toBe(true);
    at = status;
  }
  expect(at, 'the transitions lead to the status').toBe(detail.status);
  const outToReturned = statuses.some((status, index) => status === 'RETURNED' && (index === 0 ? 'PLACED' : statuses[index - 1]) === 'OUT_FOR_DELIVERY');
  if (outToReturned) expect(detail.cancellationRequest !== null, 'OUT to RETURNED needs a Cancellation Request').toBe(true);
  for (const [index, entry] of transitions.entries()) {
    expect(Date.parse(entry.at) >= Date.parse(detail.placedAt), `transition ${index} is not before the placement`).toBe(true);
    if (index > 0) {
      expect(Date.parse(entry.at) >= Date.parse(transitions[index - 1].at), `transition ${index} follows the previous one`)
        .toBe(true);
    }
  }

  expect(Array.isArray(detail.reviews), 'reviews is an array').toBe(true);
  for (const [index, entry] of detail.reviews.entries()) {
    expectKeys(entry, reviewEntryKeys, `review ${index}`);
    expect(isReviewEntry(entry), `review ${index} has a known decision, a revision from 1, an actor and a reason only on a rejection`)
      .toBe(true);
    expectInstant(entry.at, `review ${index} at`);
    expect(Date.parse(entry.at) >= Date.parse(detail.placedAt), `review ${index} is not before the placement`).toBe(true);
    if (index > 0) {
      expect(Date.parse(entry.at) >= Date.parse(detail.reviews[index - 1].at), `review ${index} is not older than review ${index - 1}`)
        .toBe(true);
    }
  }
  if (!flagged) expect(detail.reviews.length, 'an Order that needs no review has no decision').toBe(0);
  const rejections = detail.reviews.filter((entry) => entry.decision === 'REJECTED');
  expect(rejections.length <= 1, 'at most one rejection').toBe(true);
  expect(detail.review === 'REJECTED', 'REJECTED exactly when a rejection is recorded').toBe(rejections.length === 1);
  if (rejections.length === 1) {
    expect(detail.reviews.at(-1)?.decision, 'the rejection is the last decision').toBe('REJECTED');
    expect(detail.status, 'a rejected Order is cancelled').toBe('CANCELLED');
    const cancelled = transitions.at(-1)!;
    expect(cancelled.at === rejections[0].at && cancelled.actor === rejections[0].actor,
      'the cancellation has the rejection\'s time and actor').toBe(true);
    expect(cancelled.note === null && !cancelled.byCustomer, 'a rejection\'s cancellation has no note and is staff').toBe(true);
  } else {
    // Ticket 38 §4.4: any other CANCELLED entry is either the customer's (no actor, no note) or staff's (a reason).
    for (const [index, entry] of transitions.entries()) {
      if (entry.status !== 'CANCELLED') continue;
      expect(entry.byCustomer || entry.note !== null,
        `transition ${index} is a customer cancellation or a staff one with a reason`).toBe(true);
    }
  }
  if (detail.review === 'APPROVED') {
    expect(detail.reviews.some((entry) => entry.decision === 'APPROVED'), 'APPROVED has a recorded approval').toBe(true);
  }

  expectAssignments(detail, transitions);
  expectRevisions(detail, stored, revised);
  expectCancellationRequest(detail, transitions, expected.cancellationRequest);

  expect(Number.isInteger(detail.version) && detail.version >= 0, 'version is a non-negative integer').toBe(true);
  const cancelledWithoutRejection = statuses.includes('CANCELLED') && rejections.length === 0 ? 1 : 0;
  const counted: string[] = ['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'DELIVERED', 'RETURNED'];
  // A change of person while Ready is its own version bump; an assignment made by a transition (Mark ready, a retry)
  // shares that transition's instant and adds none.
  const standalone = detail.assignments.filter((entry) => !transitions.some((transition) => transition.at === entry.at)).length;
  const derived = statuses.filter((status) => counted.includes(status)).length + detail.reviews.length
    + cancelledWithoutRejection + standalone + detail.revisions.length
    + (detail.cancellationRequest === null ? 0 : 1 + detail.cancellationRequest.notes.length);
  expect(detail.version, expected.version === undefined ? 'version counts the changes' : 'version is orders.version')
    .toBe(expected.version ?? derived);
  expectNoForbiddenKeys(body);
  return detail;
}

/**
 * Ticket 39 (plan 4.2): `revision` is `1 + revisions` (1..21); `revisions` oldest first with exact keys, the numbers
 * 2.. in order, a UTC instant not before the placement, an actor that is null or a username, a stored note, and
 * `changes` sorted by line (1..50, each line once, `to < from`). The chain leads from the placed quantities to the
 * current `quantities`, and no revision leaves every line at 0. Pure; messages name the field.
 */
function expectRevisions(detail: StaffOrderDetail, stored: StoredOrder, revised: { revisions: number; quantities: number[] }): void {
  expect(Array.isArray(detail.revisions), 'revisions is an array').toBe(true);
  expect(detail.revisions.length, 'the number of revisions').toBe(revised.revisions);
  expect(detail.revisions.length <= maxRevisions, 'at most 20 revisions').toBe(true);
  expect(detail.revision, 'revision is one more than the revisions').toBe(revised.revisions + 1);
  const current = stored.lines.map((line) => line.quantity);
  let previousAt = Date.parse(detail.placedAt);
  for (const [index, entry] of detail.revisions.entries()) {
    expectKeys(entry, revisionEntryKeys, `revision ${index}`);
    expect(entry.revision, `revision ${index} number`).toBe(index + 2);
    expectInstant(entry.at, `revision ${index} at`);
    expect(Date.parse(entry.at) >= previousAt, `revision ${index} is not before the previous change`).toBe(true);
    previousAt = Date.parse(entry.at);
    expect(entry.actor === null || (typeof entry.actor === 'string' && entry.actor.length > 0), `revision ${index} actor`)
      .toBe(true);
    expect(isStoredText(entry.note), `revision ${index} note is 1-500 characters`).toBe(true);
    expect(Array.isArray(entry.changes) && entry.changes.length >= 1 && entry.changes.length <= 50,
      `revision ${index} has 1-50 changes`).toBe(true);
    for (const [position, change] of entry.changes.entries()) {
      expectKeys(change, revisionChangeKeys, `revision ${index} change ${position}`);
      expect(Number.isInteger(change.line) && change.line >= 1 && change.line <= stored.lines.length,
        `revision ${index} change ${position} names a line of the Order`).toBe(true);
      if (position > 0) {
        expect(change.line > entry.changes[position - 1].line, `revision ${index} change ${position} is sorted by line`).toBe(true);
      }
      expect(current[change.line - 1] === change.from, `revision ${index} change ${position} starts from the current quantity`)
        .toBe(true);
      expect(Number.isInteger(change.to) && change.to >= 0 && change.to < change.from,
        `revision ${index} change ${position} lowers the quantity`).toBe(true);
      current[change.line - 1] = change.to;
    }
    expect(current.some((quantity) => quantity > 0), `revision ${index} leaves a line`).toBe(true);
  }
  expect(current, 'the revisions lead to the current quantities').toEqual(revised.quantities);
}

/**
 * Ticket 43 (impl plan 4.2): `cancellationRequest` is null unless `expected` names one; then exactly `{reason, note, at,
 * actor, outcome, notes}` in that order, a known reason, a stored note of 1-500 characters, a UTC instant between the
 * Out entry and now, a null or non-empty actor, `outcome` null while the status is Out or Failed and `DELIVERED` or
 * `RETURNED` as the status says, and at most 20 `notes` (each exactly `{note, at, actor}`, oldest first, not before the
 * request). A request exists only for an Order that went Out. Pure; messages name the field.
 */
function expectCancellationRequest(detail: StaffOrderDetail, transitions: HistoryEntry[],
  expected: DetailExpectation['cancellationRequest']): void {
  const request = detail.cancellationRequest;
  if (expected === undefined) {
    expect(request, 'no Cancellation Request is expected').toBeNull();
    return;
  }
  expect(request !== null, 'the Cancellation Request is present').toBe(true);
  const view = request!;
  expect(Object.keys(view), 'cancellationRequest keys and order').toEqual(cancellationRequestKeyOrder);
  expect(cancellationReasons.includes(view.reason), 'the reason is a known code').toBe(true);
  expect(view.reason, 'the recorded reason').toBe(expected.reason);
  expect(isStoredText(view.note), 'the request note is 1-500 characters').toBe(true);
  if (expected.note !== undefined) expect(view.note === javaStrip(expected.note), 'the request note is the stripped note').toBe(true);
  expectInstant(view.at, 'cancellationRequest at');
  const out = transitions.find((entry) => entry.status === 'OUT_FOR_DELIVERY');
  expect(out !== undefined, 'a request exists only for an Order that went Out').toBe(true);
  expect(Date.parse(view.at) >= Date.parse(out!.at), 'the request is not before the pickup').toBe(true);
  expect(view.actor === null || (typeof view.actor === 'string' && view.actor !== ''), 'cancellationRequest actor').toBe(true);
  if (expected.actor !== undefined) expect(view.actor === expected.actor, 'the request actor').toBe(true);
  const outcome = detail.status === 'DELIVERED' ? 'DELIVERED' : detail.status === 'RETURNED' ? 'RETURNED' : null;
  expect(view.outcome, 'the outcome follows the status').toBe(outcome);
  expect(Array.isArray(view.notes) && view.notes.length <= maxCoordinationNotes, 'at most 20 coordination notes').toBe(true);
  let previous = Date.parse(view.at);
  for (const [index, entry] of view.notes.entries()) {
    expect(Object.keys(entry), `coordination note ${index} keys and order`).toEqual(coordinationNoteKeyOrder);
    expect(isStoredText(entry.note), `coordination note ${index} is 1-500 characters`).toBe(true);
    expectInstant(entry.at, `coordination note ${index} at`);
    expect(Date.parse(entry.at) >= previous, `coordination note ${index} is not older than the one before`).toBe(true);
    previous = Date.parse(entry.at);
    expect(entry.actor === null || (typeof entry.actor === 'string' && entry.actor !== ''), `coordination note ${index} actor`)
      .toBe(true);
  }
  if (expected.notes !== undefined) {
    expect(view.notes.map((entry) => entry.note), 'the coordination notes').toEqual(expected.notes.map(javaStrip));
  }
}

/**
 * Ticket 40 (§4.3, D19): `deliveryPerson` is null exactly while no assignment exists, else exactly `{username,
 * eligible}` naming the last assignment's person (unless that user was deleted); `assignments` oldest first, each
 * with exact keys and a UTC instant not before the previous one; an assignee exactly when the history passed Mark
 * ready; the first assignment shares the `READY_FOR_DELIVERY` entry's time and actor (one command, one instant). Pure.
 */
function expectAssignments(detail: StaffOrderDetail, transitions: HistoryEntry[]): void {
  expect(Array.isArray(detail.assignments), 'assignments is an array').toBe(true);
  for (const [index, entry] of detail.assignments.entries()) {
    expectKeys(entry, assignmentEntryKeys, `assignment ${index}`);
    expectInstant(entry.at, `assignment ${index} at`);
    for (const key of ['deliveryPerson', 'actor'] as const) {
      expect(entry[key] === null || (typeof entry[key] === 'string' && entry[key] !== ''), `assignment ${index} ${key}`)
        .toBe(true);
    }
    if (index > 0) {
      expect(Date.parse(entry.at) >= Date.parse(detail.assignments[index - 1].at),
        `assignment ${index} is not older than assignment ${index - 1}`).toBe(true);
    }
  }
  const ready = transitions.find((entry) => entry.status === 'READY_FOR_DELIVERY');
  expect(detail.assignments.length > 0, 'assignments exist exactly when the Order was marked ready').toBe(ready !== undefined);
  if (assignedStatuses.includes(detail.status)) {
    expect(detail.deliveryPerson !== null, 'an Order from Ready to Returned has a delivery person').toBe(true);
  }
  if (detail.assignments.length === 0) {
    expect(detail.deliveryPerson, 'no delivery person before Mark ready').toBeNull();
    return;
  }
  expect(detail.assignments[0].at === ready!.at && detail.assignments[0].actor === ready!.actor,
    'the first assignment has the Mark ready entry\'s time and actor').toBe(true);
  if (detail.deliveryPerson !== null) {
    expectKeys(detail.deliveryPerson, deliveryPersonKeys, 'deliveryPerson');
    expect(typeof detail.deliveryPerson.username === 'string' && detail.deliveryPerson.username !== '',
      'deliveryPerson.username').toBe(true);
    expect(typeof detail.deliveryPerson.eligible, 'deliveryPerson.eligible is a boolean').toBe('boolean');
    const last = detail.assignments.at(-1)!.deliveryPerson;
    if (last !== null) {
      expect(detail.deliveryPerson.username === last, 'deliveryPerson is the last assignment\'s person').toBe(true);
    }
  }
}

/**
 * A private staff answer: `status`, `no-store`, a request id, no cookie; returns the parsed body (unchecked). The one
 * tolerated header is the API's existing clearing of an incoming `XSRF-TOKEN` (an `ApiSession` holds that cookie right
 * after a refresh, and every Bearer-authenticated route expires it); it sets no value.
 */
export async function expectStaffJson(response: APIResponse | Response, status = 200): Promise<unknown> {
  expect(response.status(), 'staff Order answer status').toBe(status);
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  const cookies = (headers['set-cookie'] ?? '').split('\n').filter((cookie) => cookie !== '');
  expect(cookies.filter((cookie) => !/^XSRF-TOKEN=;/.test(cookie)), 'a staff Order answer sets no cookie').toEqual([]);
  return JSON.parse(await response.text()) as unknown;
}

/**
 * The bounded error envelope of a staff Order answer (plan §4.1): `status`, `no-store`, exactly `code`, `message` and
 * `requestId`, the backend's message for `code` (unless `checkMessage` is false) and the `requestId` echoed in
 * `X-Request-ID`. Works on API and page responses; the failure messages name keys, never values.
 */
export async function expectStaffError(response: APIResponse | Response, status: number, code: ErrorCode,
  checkMessage = true): Promise<void> {
  expect(response.status(), `status for ${code}`).toBe(status);
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', `Cache-Control for ${code}`).toMatch(/(^|[\s,])no-store($|[\s,])/);
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'error envelope keys').toEqual(['code', 'message', 'requestId']);
  expect(body.code, 'error code').toBe(code);
  if (checkMessage) expect(body.message, `message for ${code}`).toBe(errorMessages[code]);
  expect(typeof body.requestId === 'string' && body.requestId === headers['x-request-id'],
    'requestId echoes X-Request-ID').toBe(true);
}

/** Every refused confirm (plan D7): `409 STALE_UPDATE` with the bounded envelope. */
export function expectStaleAnswer(response: APIResponse | Response): Promise<void> {
  return expectStaffError(response, 409, 'STALE_UPDATE');
}

/** A `200` queue response that passes `expectQueuePage`. */
export async function expectQueueResponse(response: APIResponse | Response,
  options: { page: number; status: QueueFilter }): Promise<QueuePage> {
  return expectQueuePage(await expectStaffJson(response), options);
}

/**
 * What a spec expects of the detail's `payment` (Ticket 42). Every field defaults to "nothing collected": state
 * `NOT_COLLECTED`, `collected` and `excess` `0.00`, no entries, none voided.
 */
export type PaymentExpectation = {
  state?: PaymentState; collected?: string; excess?: string;
  /** The number of `collections` entries, and how many of them are voided. */
  entries?: number; voided?: number;
  /** The active entry (the last one) when given: amount, actor, note and `collectedAt`. */
  active?: { amount?: string; actor?: string; note?: string | null; collectedAt?: string };
  /**
   * Ticket 35: the check of the A7 refund keys (`refundSupport.refundCheck`). Absent, the no-customer-request values of
   * the E2E plan's section 12 hold, derived from this expectation (never from the body): `refunded` `0.00`, `ownOrder`
   * `false`; with an expected excess one pending `COLLECTION_EXCESS` request for it (`openRefund` the excess,
   * `refundable` the payable, `minApproval` `"0.01"`, Q11), else `openRefund` `0.00`, `refundable` the collected
   * amount, `minApproval` `null` and no entries. A spec with a customer request, a withdrawn or decided entry passes it.
   */
  refund?: (payment: StaffPayment) => void;
};

/** A canonical money string as whole minor units (`'316.50'` is 31650n). */
export function minorUnits(money: string): bigint {
  expect(moneyPattern.test(money), 'a canonical money string').toBe(true);
  return BigInt(money.replace('.', ''));
}

/** A UTF-16 length in 1..500 that is not blank, the stored shape of a collection note or void reason (T37-REASON). */
function isStoredText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= 500 && value === value.trim();
}

/**
 * Asserts the staff detail's `payment` of Ticket 42's plan C4 and returns it typed: exact keys in the order
 * `method, state, payable, collected, excess, collections` then the A7 refund keys; `COD`; money strings; `payable` equal to
 * `summaryTotal` (the Order's `summary.total`); the Ticket 35 keys follow `collections` and are checked by
 * `expected.refund` or the no-request default; `collections` oldest first, each entry with exact keys in order,
 * a positive amount, UTC instants with `collectedAt` not after `recordedAt`, a note that is `null` or 1-500 characters,
 * and void fields that are all `null` or `voidedAt` and `voidReason` both set (`voidedBy` may be `null` for a removed
 * User); at most one active (not voided) entry, and it is the newest (a record needs the earlier one voided);
 * `state` `COLLECTED` exactly when an entry is active (D12), `collected` its amount or `0.00`, and
 * `excess = max(0, collected - payable)`. Then `expected` (default: nothing collected, no entries). Pure; messages name
 * the field, never a value.
 */
export function expectPayment(payment: unknown, summaryTotal: string, expected: PaymentExpectation = {}): StaffPayment {
  expectKeys(payment, paymentKeys, 'payment');
  expect(Object.keys(payment as object), 'payment key order').toEqual(paymentKeyOrder);
  const view = payment as StaffPayment;
  expect(view.method, 'method is COD').toBe('COD');
  expect(['NOT_COLLECTED', 'COLLECTED'].includes(view.state), 'state is known').toBe(true);
  for (const key of ['payable', 'collected', 'excess'] as const) {
    expect(typeof view[key] === 'string' && moneyPattern.test(view[key]), `${key} is a money string`).toBe(true);
  }
  expect(view.payable === summaryTotal, 'payable is the summary total').toBe(true);
  expect(Array.isArray(view.collections), 'collections is an array').toBe(true);
  for (const [index, entry] of view.collections.entries()) {
    expectKeys(entry, collectionEntryKeys, `collection ${index}`);
    expect(Object.keys(entry), `collection ${index} key order`).toEqual(collectionEntryKeyOrder);
    expect(typeof entry.amount === 'string' && moneyPattern.test(entry.amount) && minorUnits(entry.amount) > 0n,
      `collection ${index} amount is a positive money string`).toBe(true);
    expectInstant(entry.collectedAt, `collection ${index} collectedAt`);
    expectInstant(entry.recordedAt, `collection ${index} recordedAt`);
    expect(Date.parse(entry.collectedAt) <= Date.parse(entry.recordedAt), `collection ${index} was collected before it was recorded`)
      .toBe(true);
    expect(entry.actor === null || (typeof entry.actor === 'string' && entry.actor.length > 0), `collection ${index} actor`)
      .toBe(true);
    expect(entry.note === null || isStoredText(entry.note), `collection ${index} note is null or 1-500 characters`).toBe(true);
    expect((entry.voidedAt === null) === (entry.voidReason === null), `collection ${index} voidedAt and voidReason go together`)
      .toBe(true);
    if (entry.voidedAt === null) {
      expect(entry.voidedBy, `collection ${index} is not voided, so it has no voider`).toBeNull();
    } else {
      expectInstant(entry.voidedAt, `collection ${index} voidedAt`);
      expect(entry.voidedBy === null || (typeof entry.voidedBy === 'string' && entry.voidedBy.length > 0),
        `collection ${index} voidedBy`).toBe(true);
      expect(isStoredText(entry.voidReason), `collection ${index} void reason is 1-500 characters`).toBe(true);
    }
    if (index > 0) {
      expect(Date.parse(entry.recordedAt) >= Date.parse(view.collections[index - 1].recordedAt),
        `collection ${index} follows collection ${index - 1}`).toBe(true);
    }
  }
  const active = view.collections.filter((entry) => entry.voidedAt === null);
  expect(active.length <= 1, 'at most one active collection').toBe(true);
  if (active.length === 1) expect(view.collections.at(-1) === active[0], 'the active collection is the newest').toBe(true);
  expect(view.state === 'COLLECTED', 'COLLECTED exactly when a collection is active').toBe(active.length === 1);
  const collected = active.length === 1 ? active[0].amount : '0.00';
  expect(view.collected === collected, 'collected is the active amount').toBe(true);
  const over = minorUnits(collected) - minorUnits(view.payable);
  expect(minorUnits(view.excess) === (over > 0n ? over : 0n), 'excess is max(0, collected - payable)').toBe(true);

  expect(view.state, 'the expected state').toBe(expected.state ?? 'NOT_COLLECTED');
  expect(view.collected === (expected.collected ?? '0.00'), 'the expected collected amount').toBe(true);
  expect(view.excess === (expected.excess ?? '0.00'), 'the expected excess').toBe(true);
  expect(view.collections.length, 'the expected number of entries').toBe(expected.entries ?? 0);
  expect(view.collections.length - active.length, 'the expected number of voided entries').toBe(expected.voided ?? 0);
  if (expected.active !== undefined) {
    expect(active.length, 'an active collection is expected').toBe(1);
    const [entry] = active;
    if (expected.active.amount !== undefined) expect(entry.amount === expected.active.amount, 'the active amount').toBe(true);
    if (expected.active.actor !== undefined) expect(entry.actor === expected.active.actor, 'the active actor').toBe(true);
    if (expected.active.note !== undefined) expect(entry.note === expected.active.note, 'the active note').toBe(true);
    if (expected.active.collectedAt !== undefined) {
      expect(Date.parse(entry.collectedAt) === Date.parse(expected.active.collectedAt), 'the active collectedAt').toBe(true);
    }
  }
  (expected.refund ?? noRequestRefund(expected))(view);
  return view;
}

/** The default `PaymentExpectation.refund`: the no-customer-request values (see `PaymentExpectation.refund`). */
function noRequestRefund(expected: PaymentExpectation): (payment: StaffPayment) => void {
  const collected = expected.collected ?? '0.00';
  const excess = expected.excess ?? '0.00';
  const pendingExcess = minorUnits(excess) > 0n;
  return (view) => {
    expect(view.refunded === '0.00', 'the expected refunded amount').toBe(true);
    expect(view.openRefund === (pendingExcess ? excess : '0.00'), 'the expected openRefund').toBe(true);
    expect(view.refundable === (pendingExcess ? view.payable : collected), 'the expected refundable').toBe(true);
    expect(view.minApproval === (pendingExcess ? '0.01' : null), 'the expected minApproval').toBe(true);
    expect(view.ownOrder, 'the expected ownOrder').toBe(false);
    expect(Array.isArray(view.refunds), 'refunds is an array').toBe(true);
    const refunds = view.refunds as { source?: unknown; state?: unknown; requestedAmount?: unknown }[];
    expect(refunds.length, 'the expected number of refund entries').toBe(pendingExcess ? 1 : 0);
    if (pendingExcess) {
      const [entry] = refunds;
      expect(entry.source === 'COLLECTION_EXCESS' && entry.state === 'PENDING_REVIEW' && entry.requestedAmount === excess,
        'one pending excess request for the excess').toBe(true);
    }
  };
}

/** A `200` detail (or confirm, approve or reject) response that passes `expectStaffOrderDetail`. */
export async function expectStaffDetailResponse(response: APIResponse | Response, stored: StoredOrder,
  expected: DetailExpectation = {}): Promise<StaffOrderDetail> {
  return expectStaffOrderDetail(await expectStaffJson(response), stored, expected);
}

const pagePattern = /^(0|[1-9][0-9]{0,8})$/;

/**
 * Asserts a queue request's query (`URL.search`) uses only plan §4.2's keys, each at most once: `status` (`PLACED`,
 * `CONFIRMED` or Ticket 40's `READY_FOR_DELIVERY`), or Ticket 37's `review` (`PENDING` only, never with `status`, D12),
 * or Ticket 42's `collection` (`DUE` only), or Ticket 52's `messages` (`FAILED` only), each never with another filter,
 * and `page`. Returns the tab and page it asks for (`REVIEW` for `review=PENDING`, `CASH_TO_RECORD` for
 * `collection=DUE`, `MESSAGES` for `messages=FAILED`, `ALL` for none of the keys, page 0 when absent). Pure.
 */
export function expectQueueQuery(search: string): { status: QueueFilter; page: number } {
  const params = new URLSearchParams(search);
  const keys = [...params.keys()];
  expect(keys.every((key) => key === 'status' || key === 'review' || key === 'collection' || key === 'messages'
    || key === 'refund' || key === 'page'), 'only the status, review, collection, refund, messages and page keys').toBe(true);
  expect(new Set(keys).size, 'no repeated key').toBe(keys.length);
  const status = params.get('status');
  const review = params.get('review');
  const collection = params.get('collection');
  const refund = params.get('refund');
  const messages = params.get('messages');
  const page = params.get('page');
  expect(status !== null && review !== null, 'never status and review together').toBe(false);
  expect(collection !== null && (status !== null || review !== null), 'never collection with status or review').toBe(false);
  expect(refund !== null && (status !== null || review !== null || collection !== null),
    'never refund with status, review or collection').toBe(false);
  expect(messages !== null && (status !== null || review !== null || collection !== null || refund !== null),
    'never messages with status, review, collection or refund').toBe(false);
  if (collection !== null) expect(collection, 'the only collection filter').toBe('DUE');
  if (refund !== null) expect(['PENDING', 'APPROVED'], 'the only refund filters').toContain(refund);
  if (messages !== null) expect(messages, 'the only messages filter').toBe('FAILED');
  if (status !== null) expect(queueStatusFilters.includes(status as QueueStatusFilter), 'a known status').toBe(true);
  if (review !== null) expect(review, 'the only review filter').toBe('PENDING');
  if (page !== null) expect(pagePattern.test(page), 'a page number').toBe(true);
  const filter: QueueFilter = review !== null ? 'REVIEW' : collection !== null ? 'CASH_TO_RECORD'
    : refund === 'APPROVED' ? 'REFUNDS_TO_SEND' : refund !== null ? 'REFUNDS' : messages !== null ? 'MESSAGES' : (status ?? 'ALL') as QueueFilter;
  return { status: filter, page: page === null ? 0 : Number(page) };
}

/**
 * The queue query for a tab and page: `?status=PLACED&page=0`, `?review=PENDING&page=0` for Review,
 * `?collection=DUE&page=0` for Cash to record, `?messages=FAILED&page=0` for Failed messages, `?page=0` for All.
 */
export function queueQuery(status: QueueFilter, page = 0): string {
  if (status === 'ALL') return `?page=${page}`;
  if (status === 'CASH_TO_RECORD') return `?collection=DUE&page=${page}`;
  if (status === 'REFUNDS') return `?refund=PENDING&page=${page}`;
  if (status === 'REFUNDS_TO_SEND') return `?refund=APPROVED&page=${page}`;
  if (status === 'MESSAGES') return `?messages=FAILED&page=${page}`;
  return status === 'REVIEW' ? `?review=PENDING&page=${page}` : `?status=${status}&page=${page}`;
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/**
 * The staff Order routes over `session` (its Bearer, refreshed when old). Every method returns the raw response.
 * `confirm` sends exactly `{"version": n}` as JSON; `raw` sends any method, path, body and headers, for malformed input.
 */
export function staffOrdersApi(session: ApiSession) {
  return {
    queue: (query = '') => session.call('GET', `${staffOrderRoutes.queue}${query}`),
    detail: (orderId: string) => session.call('GET', staffOrderRoutes.detail(orderId)),
    confirm: (orderId: string, version: number) => session.call('POST', staffOrderRoutes.confirm(orderId), {
      data: JSON.stringify({ version }), headers: { 'Content-Type': 'application/json' },
    }),
    raw: (method: 'GET' | 'POST', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
  };
}
export type StaffOrdersApi = ReturnType<typeof staffOrdersApi>;

/** Where `findInQueue` found an Order: the item, its 0-based page and that page's body. */
export type QueueHit = { item: QueueItem; pageIndex: number; page: QueuePage };

/**
 * Walks the `status` tab from page 0 until `trackingNumber` is listed or the pages reach `totalItems`, checking each
 * page with `expectQueuePage`. Returns the hit, or `null` when the tab does not list the Order. The queue is global
 * (every test's Orders), so a spec never assumes a page; Placed sorts oldest first, so a new Order is on its last pages.
 */
export async function findInQueue(session: ApiSession, trackingNumber: string, status: QueueFilter):
  Promise<QueueHit | null> {
  const api = staffOrdersApi(session);
  for (let pageIndex = 0; pageIndex < 10_000; pageIndex += 1) {
    const page = await expectQueueResponse(await api.queue(queueQuery(status, pageIndex)), { page: pageIndex, status });
    const item = page.items.find((entry) => entry.trackingNumber === trackingNumber);
    if (item) return { item, pageIndex, page };
    if ((pageIndex + 1) * page.size >= page.totalItems) return null;
  }
  throw new Error('More queue pages than expected');
}

/** `findInQueue` that must find the Order; the failure names the tab, never the Tracking Number. */
export async function queueHit(session: ApiSession, trackingNumber: string, status: QueueFilter): Promise<QueueHit> {
  const hit = await findInQueue(session, trackingNumber, status);
  expect(hit !== null, `the Order is listed under ${status}`).toBe(true);
  return hit!;
}

/** A fresh access token for `member` from a password sign-in (Node `fetch`), as `awaitDeliveryState` asks for. */
export function signInFor(member: Pick<Customer, 'username' | 'password'>): () => Promise<string> {
  return async () => {
    const response = await fetch(new URL('/api/auth/login', apiUrl), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: member.username, password: member.password }),
    });
    if (response.status !== 200) throw new Error(`The staff sign-in answered ${response.status}`);
    return (await response.json() as { accessToken: string }).accessToken;
  };
}

/** The names of the complete capture files in `directory`, for a baseline taken before a confirm. */
export function captureNames(directory: string): Set<string> {
  return new Set(capturedMessages(directory).map((file) => file.file));
}

/** The complete capture files of `directory` that are not in `baseline`. */
export function newCaptures(directory: string, baseline: Set<string>): CapturedFile[] {
  return capturedMessages(directory).filter((file) => !baseline.has(file.file));
}

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

/** One `order_status_changes` row as `statusEvents` reads it; `actor` is the actor's username (null when deleted). */
export type StatusEvent = {
  fromStatus: string; toStatus: string; actor: string | null; occurredAt: string; orderVersion: number;
  hasRequestId: boolean;
};

/** `trackingNumber` after checking its shape, so it can go into SQL; throws naming `helper` otherwise. */
export function checkedTrackingNumber(helper: string, trackingNumber: string): string {
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error(`${helper} accepts only a Tracking Number`);
  return trackingNumber;
}

/** The SQL sub-select of the id of the Order with a checked `trackingNumber`. */
export function orderIdSql(schema: string, trackingNumber: string): string {
  return `(SELECT id FROM ${schema}.orders WHERE tracking_number = '${trackingNumber}')`;
}

/** The audit rows of the Order with `trackingNumber`, oldest first, with the Order version each one recorded. */
export function statusEvents(trackingNumber: string): StatusEvent[] {
  const schema = checkedTarget('statusEvents');
  const order = orderIdSql(schema, checkedTrackingNumber('statusEvents', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('fromStatus', c.from_status, 'toStatus', c.to_status,`
    + ` 'actor', u.username, 'occurredAt', c.occurred_at, 'orderVersion', c.order_version,`
    + ` 'hasRequestId', c.request_id IS NOT NULL) ORDER BY c.occurred_at, c.order_version), '[]'::json)`
    + ` FROM ${schema}.order_status_changes c LEFT JOIN ${schema}.users u ON u.id = c.actor_user_id`
    + ` WHERE c.order_id = ${order};`);
  if (!rows) throw new Error('statusEvents returned no database projection');
  return JSON.parse(rows) as StatusEvent[];
}

/** The `orders.version` column of the Order with `trackingNumber`. */
export function orderVersion(trackingNumber: string): number {
  const schema = checkedTarget('orderVersion');
  const value = psql(`SELECT version FROM ${schema}.orders`
    + ` WHERE tracking_number = '${checkedTrackingNumber('orderVersion', trackingNumber)}';`);
  if (!/^[0-9]+$/.test(value)) throw new Error('orderVersion found no Order');
  return Number(value);
}

/** The outbox rows of the Order with `trackingNumber`, counted by event type (`{}` when none). */
export function orderEventCounts(trackingNumber: string): Record<string, number> {
  const schema = checkedTarget('orderEventCounts');
  const order = orderIdSql(schema, checkedTrackingNumber('orderEventCounts', trackingNumber));
  const rows = psql(`SELECT coalesce(json_object_agg(t.event_type, t.n), '{}'::json) FROM (SELECT e.event_type,`
    + ` count(*) AS n FROM ${schema}.outbox_events e WHERE e.order_id = ${order} GROUP BY e.event_type) t;`);
  if (!rows) throw new Error('orderEventCounts returned no database projection');
  return JSON.parse(rows) as Record<string, number>;
}

/** The one stored Order with `trackingNumber` (`storedOrders`), for the detail checks; fails unless exactly one. */
export function storedOrderOf(trackingNumber: string): StoredOrder {
  const orders = storedOrders({ trackingNumbers: [checkedTrackingNumber('storedOrderOf', trackingNumber)] });
  if (orders.length !== 1) throw new Error('storedOrderOf found no single Order');
  return orders[0];
}

/** An Order as accepted: Ticket 33's `OrderSnapshot` without `status`, for immutability checks. */
export type AcceptedOrder = Omit<OrderSnapshot, 'status'>;

/** Ticket 33's `orderSnapshot` of `trackingNumbers` without `status`: everything a confirm must leave unchanged. */
export function acceptedSnapshot(trackingNumbers: string[]): AcceptedOrder[] {
  return orderSnapshot(trackingNumbers).map((order) => {
    const snapshot: Partial<OrderSnapshot> = { ...order };
    delete snapshot.status;
    return snapshot as AcceptedOrder;
  });
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const detailPath = /^\/api\/staff\/orders\/[^/]+$/;
const confirmPath = /^\/api\/staff\/orders\/[^/]+\/confirm$/;

/** `GET /api/staff/orders` (any query) on the API origin. */
export const isQueueRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === staffOrderRoutes.queue;
/** `GET /api/staff/orders/{orderId}` on the API origin. */
export const isStaffDetailRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && detailPath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/confirm` on the API origin. */
export const isConfirmRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && confirmPath.test(url.pathname);

const responseWait = { timeout: 30_000 };

function answeredWhere(page: Page, matches: RequestMatch): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && matches(new URL(response.url()), response.request().method()), responseWait);
}

/** The next answered (not `401`) queue response of the page; start it before the action. */
export function queueResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isQueueRequest);
}

/** The next answered (not `401`) staff detail response of the page; start it before the action. */
export function staffDetailResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isStaffDetailRequest);
}

/** The next answered (not `401`) confirm response of the page; start it before the action. */
export function confirmResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isConfirmRequest);
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** The `/staff` **Orders** link (first of the staff pages, Admin and Moderator). */
export function staffOrdersLink(page: Page): Locator {
  return page.getByRole('link', { name: staffOrdersCopy.ordersLink, exact: true });
}

/** An exact, anchored pattern for `text` (regular-expression characters escaped). */
function exactly(text: string): RegExp {
  return new RegExp(`^${escapeRegExp(text)}$`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
}

/**
 * A pattern for a summary that starts with `name` as a whole word: it accepts a trailing status chip ("Payment",
 * "PaymentCOD · collected") but not a longer word ("Payments") or a summary that only contains `name`.
 */
export function leadingText(name: string): RegExp {
  return new RegExp(`^${escapeRegExp(name)}(?![a-z])`);
}

/**
 * `/staff/orders` locators and loaders (plan §7.2; design `staff-orders.html`). The loaders wait for the queue answer
 * an action causes, check it with `expectQueuePage` for the request's own tab and page, and then wait until the table
 * lists exactly that page's Tracking Numbers in order, so every UI page is compared with the API page it showed.
 * Cells are read by the fixed column order of plan §7.2: Order, Type, Status, Review, Payment, Total.
 */
export function queueUi(page: Page) {
  const main = page.getByRole('main');
  const table = main.getByRole('table');
  const rowLink = (trackingNumber: string) => table.getByRole('link', { name: trackingNumber, exact: true });
  // `has` is resolved inside each row, so the inner locator starts at the page, not at the table.
  const row = (trackingNumber: string) => table.getByRole('row')
    .filter({ has: page.getByRole('link', { name: trackingNumber, exact: true }) });
  const cell = (trackingNumber: string, column: number) => row(trackingNumber).locator(':scope > td, :scope > th')
    .nth(column);
  const tab = (filter: QueueFilter) => main.getByRole('button', { name: staffOrdersCopy.tabs[filter], exact: true });
  const range = main.getByText(/^Showing \d+–\d+ of \d+$/);
  const previous = main.getByRole('button', { name: staffOrdersCopy.previous, exact: true });
  const next = main.getByRole('button', { name: staffOrdersCopy.next, exact: true });
  const trackingNumbers = async (): Promise<string[]> =>
    (await table.locator('tbody').getByRole('link').allInnerTexts()).map((text) => text.trim());

  /** Runs `action`, then checks the queue answer it caused and waits for the table to show exactly that page. */
  const load = async (action: () => Promise<unknown>): Promise<QueuePage> => {
    const answered = queueResponseWhere(page);
    await action();
    const response = await answered;
    const asked = expectQueueQuery(new URL(response.url()).search);
    const body = await expectQueueResponse(response, asked);
    const expected = body.items.map((item) => item.trackingNumber);
    await expect.poll(trackingNumbers, 'the table lists the API page in order').toEqual(expected);
    return body;
  };

  const ui = {
    main,
    heading: main.getByRole('heading', { level: 1, name: staffOrdersCopy.title, exact: true }),
    tab,
    table,
    caption: table.locator('caption'),
    columnHeaders: table.getByRole('columnheader'),
    rows: table.locator('tbody tr'),
    row,
    rowLink,
    typeCell: (trackingNumber: string) => cell(trackingNumber, 1),
    statusCell: (trackingNumber: string) => cell(trackingNumber, 2),
    reviewCell: (trackingNumber: string) => cell(trackingNumber, 3),
    paymentCell: (trackingNumber: string) => cell(trackingNumber, 4),
    totalCell: (trackingNumber: string) => cell(trackingNumber, 5),
    range,
    previous,
    next,
    empty: (filter: QueueFilter) => main.getByText(staffOrdersCopy.empty[filter], { exact: true }),
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: staffOrdersCopy.retry, exact: true }),
    trackingNumbers,
    load,
    /** Loads `/staff/orders` (Placed page 0). */
    open: () => load(() => page.goto(staffOrderRoutes.queuePage)),
    /** Reloads the page (back to Placed page 0: tab and page are component state). */
    reload: () => load(() => page.reload()),
    /** Presses a tab; the tab's page 0 follows. */
    selectTab: async (filter: QueueFilter): Promise<QueuePage> => {
      const body = await load(() => tab(filter).click());
      await expect(tab(filter)).toHaveAttribute('aria-pressed', 'true');
      return body;
    },
    nextPage: () => load(() => next.click()),
    previousPage: () => load(() => previous.click()),
    /**
     * Shows the row of `trackingNumber` in the `filter` tab, wherever it is: presses the tab unless it is current,
     * stays on the current page when the row is there, else goes back to page 1 with **Previous** and forward with
     * **Next** until the row shows. Call it on a loaded queue. Returns the row and its 0-based page; the caller
     * compares that page with `findInQueue`'s.
     */
    showRow: async (trackingNumber: string, filter: QueueFilter): Promise<{ row: Locator; pageIndex: number }> => {
      if (await tab(filter).getAttribute('aria-pressed') !== 'true') await ui.selectTab(filter);
      if (await row(trackingNumber).count() === 0) {
        while (await previous.isVisible() && await previous.isEnabled()) await ui.previousPage();
        while (await row(trackingNumber).count() === 0) {
          if (!await next.isVisible() || !await next.isEnabled()) throw new Error(`The Order is not in the ${filter} tab`);
          await ui.nextPage();
        }
      }
      await expect(rowLink(trackingNumber)).toBeVisible();
      const first = Number(/^Showing (\d+)/.exec(await range.innerText())?.[1] ?? '1');
      return { row: row(trackingNumber), pageIndex: Math.floor((first - 1) / staffQueuePageSize) };
    },
  };
  return ui;
}
export type QueueUi = ReturnType<typeof queueUi>;

/** `/staff/orders/{orderId}` locators (plan §7.3; design `staff-order-detail.html`). */
export function staffDetailUi(page: Page) {
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog').filter({ hasText: staffOrdersCopy.dialogTitle });
  const disclosure = (name: string) => main.locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: leadingText(name) }) });
  const chip = (text: string) => main.locator('.chip').filter({ hasText: exactly(text) });
  return {
    main,
    heading: main.getByRole('heading', { level: 1 }),
    trackingHeading: (trackingNumber: string) => main.getByRole('heading', { level: 1, name: trackingNumber, exact: true }),
    /** The breadcrumb's **Orders** link, and the not-found view's link back to Orders. */
    ordersLink: main.getByRole('link', { name: staffOrdersCopy.ordersLink, exact: true }),
    chips: main.locator('.chip'),
    statusChip: (status: StaffOrderStatus) => chip(staffOrdersCopy.status[status]),
    reviewPendingChip: chip(staffOrdersCopy.review.PENDING),
    /** A review chip (Ticket 37 §7.2); `NOT_REQUIRED` has none on the detail, so it is not offered here. */
    reviewChip: (review: Exclude<ReviewState, 'NOT_REQUIRED'>) => main.locator('.row:has(> h1) > .chip').filter({ hasText: exactly(staffOrdersCopy.review[review]) }),
    guestChip: chip(staffOrdersCopy.type.GUEST),
    meta: main.getByText(/^Placed .+ · Cash on Delivery$/),
    /** The page's **Confirm order** button (never the dialog's). */
    confirm: main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${staffOrdersCopy.confirm}"]`),
    dialog,
    dialogHeading: dialog.getByRole('heading', { name: staffOrdersCopy.dialogTitle, exact: true }),
    dialogConfirm: dialog.getByRole('button', { name: staffOrdersCopy.confirm, exact: true }),
    dialogCancel: dialog.getByRole('button', { name: staffOrdersCopy.cancel, exact: true }),
    /** A product line by name: a table row or a line item. */
    line: (name: string) => main.locator('tbody tr, .line-item').filter({ hasText: name }),
    requiresReview: main.getByText(staffOrdersCopy.requiresReview, { exact: true }),
    deliveryDetails: disclosure(staffOrdersCopy.deliveryDetails),
    payment: disclosure(staffOrdersCopy.payment),
    /** The state chip inside the Payment summary (Ticket 42 §8.1): "COD · not collected" or "COD · collected". */
    paymentChip: (state: PaymentState = 'NOT_COLLECTED') => disclosure(staffOrdersCopy.payment).locator('summary .chip')
      .filter({ hasText: exactly(state === 'COLLECTED' ? staffOrdersCopy.paymentStateCollected : staffOrdersCopy.paymentState) }),
    history: disclosure(staffOrdersCopy.history),
    /** Opens a disclosure by its summary when it is closed. */
    open: async (details: Locator): Promise<void> => {
      if (!await details.evaluate((element) => (element as HTMLDetailsElement).open)) {
        await details.locator('xpath=./summary').click();
      }
      await expect.poll(() => details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true);
    },
    success: main.getByRole('status').filter({ hasText: staffOrdersCopy.confirmed }),
    stale: main.getByRole('alert').filter({ hasText: staffOrdersCopy.stale }),
    wentThrough: main.getByRole('alert').filter({ hasText: staffOrdersCopy.confirmWentThrough }),
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: staffOrdersCopy.retry, exact: true }),
    notFound: main.getByText(/^This order can['’]t be found\.$/),
  };
}
export type StaffDetailUi = ReturnType<typeof staffDetailUi>;

/**
 * Opens `orderId`'s staff detail page and returns its checked answer (`expected` as `expectStaffOrderDetail`'s, for
 * a reviewed Order). The confirm control is offered only for `PLACED`, so the caller asserts the control against the
 * returned status.
 */
export async function openStaffDetail(page: Page, orderId: string, stored: StoredOrder,
  expected: Omit<DetailExpectation, 'id'> = {}): Promise<StaffOrderDetail> {
  const answered = staffDetailResponseWhere(page);
  await page.goto(staffOrderRoutes.detailPage(orderId));
  return expectStaffDetailResponse(await answered, stored, { ...expected, id: orderId });
}

/**
 * Confirms through the page: presses **Confirm order**, checks the dialog's statement, presses the dialog's
 * **Confirm order** and returns the confirm answer (not checked, so a `409` can be asserted).
 */
export async function confirmInPage(page: Page): Promise<Response> {
  const ui = staffDetailUi(page);
  await ui.confirm.click();
  await expect(ui.dialog).toBeVisible();
  await expect(ui.dialogHeading).toBeVisible();
  await expect(ui.dialog).toContainText(staffOrdersCopy.dialogBody);
  const answered = confirmResponseWhere(page);
  await ui.dialogConfirm.click();
  return answered;
}
