import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys } from './addresses';
import { isMoney, type CheckoutAddress } from './checkout';
import { dhakaDateValue } from './dateTime';
import { isCalendarDate } from './discounts';
import { javaStrip, noteProblem } from './noteText';
import {
  isCount, isInstant, isOrderId, isOrderStatus, isTrackingNumber, moneyMinor, projectDelivery, projectRevisedSummary,
  revisedQuantityFits, type OrderStatus, type RevisedSummary,
} from './orders';
import type { SessionClient } from './session';

export { moneyMinor };

/**
 * A queue tab: `PLACED`, `CONFIRMED`, Ticket 40's `READY_FOR_DELIVERY` or Ticket 41's `FAILED_DELIVERY` (`?status=`),
 * `REVIEW` (Ticket 37's Pending Approval queue, `?review=PENDING`), Ticket 42's `CASH_TO_RECORD` (Delivered
 * Orders with no cash collection, `?collection=DUE`) or `ALL` (no key). `CANCELLED`, `OUT_FOR_DELIVERY`, `DELIVERED`
 * and `RETURNED` are no status tab: those Orders appear under All (a Delivered one also under Cash to record). Ticket
 * 52 adds `MESSAGES` (`?messages=FAILED`, Orders with a customer message to follow up), Ticket 35 `REFUNDS`
 * (`?refund=PENDING`, Orders with a refund request to review) and Ticket 36 `REFUNDS_TO_SEND` (`?refund=APPROVED`, Orders
 * with an approved refund not yet recorded).
 */
export type StaffOrderFilter = 'PLACED' | 'CONFIRMED' | 'READY_FOR_DELIVERY' | 'FAILED_DELIVERY' | 'REVIEW'
  | 'CASH_TO_RECORD' | 'REFUNDS' | 'REFUNDS_TO_SEND' | 'MESSAGES' | 'ALL';
export type OrderType = 'GUEST' | 'ACCOUNT';
/** Ticket 37 D2: derived by the server from recorded decisions; `PENDING` until the current contents are approved. */
export type ReviewState = 'NOT_REQUIRED' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type ReviewDecision = 'APPROVED' | 'REJECTED';
export type StaffOrderItem = {
  id: string; trackingNumber: string; placedAt: string; orderType: OrderType; status: OrderStatus;
  /** Ticket 43 D10: true only while a Cancellation Request is open, so only for an Out or Failed delivery Order. */
  cancellationRequested: boolean;
  review: ReviewState; paymentMethod: 'COD'; total: string;
};
export type StaffOrderPage = { items: StaffOrderItem[]; page: number; size: number; totalItems: number };
/**
 * One Order line: `line` is its number on the Order (1 to 50), `quantity` and `lineTotal` the current figures (0 and
 * `0.00` once removed, Ticket 39) and `originalQuantity` and `originalLineTotal` the accepted placement.
 */
export type StaffOrderLine = {
  line: number; name: string; genericName: string | null; saleUnit: string; quantity: number; originalQuantity: number;
  unitPrice: string; lineTotal: string; originalLineTotal: string; requiresReview: boolean;
};
/** One line a revision lowered: from `from` units to `to` (0 removes the line). */
export type StaffOrderRevisionChange = { line: number; from: number; to: number };
/**
 * One accepted revision (Ticket 39 §4.2): its number (the first is 2; 1 is as placed), when, by whom (`actor` null for a
 * deleted account), the agreement `note` and the lines it lowered, sorted by line.
 */
export type StaffOrderRevision = {
  revision: number; at: string; actor: string | null; note: string; changes: StaffOrderRevisionChange[];
};
/** The lines a revision request lowers: `line` is the Order line's number and `quantity` the new quantity. */
export type RevisionChange = { line: number; quantity: number };
/**
 * One status change; `actor` is the staff or delivery username, or null for the placement and a deleted actor. `note`
 * (Ticket 41 D11) is the failed-attempt note, exactly on a `FAILED_DELIVERY` entry; Ticket 38 adds the staff support
 * cancellation's reason on a `CANCELLED` entry (a rejection's stays null). `byCustomer` (Ticket 38 D17) is true only on
 * a self-service `CANCELLED` entry, which then has no actor and no note.
 */
export type StaffOrderEvent = {
  status: OrderStatus; at: string; actor: string | null; note: string | null; byCustomer: boolean;
};
/** One recorded review decision (Ticket 37 §4.3); `reason` only on a rejection, `actor` null for a deleted actor. */
export type StaffOrderReview = {
  decision: ReviewDecision; contentsRevision: number; at: string; actor: string | null; reason: string | null;
};
/**
 * One assignment (Ticket 40 §4.3): `deliveryPerson` is the assignee's username and `actor` the staff username, each
 * null for a deleted user.
 */
export type StaffOrderAssignment = { deliveryPerson: string | null; at: string; actor: string | null };
/** Ticket 40 D19: the current assignee; `eligible` is false once the person can no longer deliver. */
export type StaffDeliveryPerson = { username: string; eligible: boolean };
/** Ticket 43 OQ1: who asked for the Cancellation Request. */
export type CancellationReason = 'CUSTOMER_REQUEST' | 'STORE_CAUSED';
export const cancellationReasons: readonly CancellationReason[] = ['CUSTOMER_REQUEST', 'STORE_CAUSED'];
/** Ticket 43 D19: an open request holds at most this many coordination notes. */
export const maxCoordinationNotes = 20;
/** One coordination note (Ticket 43 D19); `actor` is null for a deleted account. */
export type CoordinationNote = { note: string; at: string; actor: string | null };
/**
 * The Order's Cancellation Request (Ticket 43 D10): open (`outcome` null) while the Order is Out or Failed, then the real
 * outcome, `DELIVERED` or `RETURNED` (D5). `notes` are the coordination notes, oldest first.
 */
export type CancellationRequest = {
  reason: CancellationReason; note: string; at: string; actor: string | null; outcome: 'DELIVERED' | 'RETURNED' | null;
  notes: CoordinationNote[];
};
/**
 * One History line (Ticket 37 §7.2, Ticket 40 §10.1, Ticket 39): a status change, a review decision, a change of
 * delivery person or a revision, merged by time. The `READY_FOR_DELIVERY` status line carries the first assignee (`deliveryPerson`, null for a
 * deleted user); every later assignment is its own `assignment` line.
 */
export type StaffOrderTimelineEntry = { kind: 'status'; entry: StaffOrderEvent; deliveryPerson?: string | null }
  | { kind: 'review'; entry: StaffOrderReview } | { kind: 'assignment'; entry: StaffOrderAssignment }
  | { kind: 'revision'; entry: StaffOrderRevision };
/**
 * One cash collection of the Payment disclosure (Ticket 42 C4): the amount received, when it was received and recorded, by
 * whom, and the optional note. A voided entry also carries when and by whom it was voided and why; `actor` and
 * `voidedBy` are null for a deleted user.
 */
export type CollectionEntry = {
  amount: string; collectedAt: string; recordedAt: string; actor: string | null; note: string | null;
  voidedAt: string | null; voidedBy: string | null; voidReason: string | null;
};
export type PaymentState = 'NOT_COLLECTED' | 'COLLECTED';
export type RefundSource = 'CUSTOMER' | 'COLLECTION_EXCESS';
/**
 * A request's state as staff see it: `PENDING_REVIEW` and `APPROVED` are open; `WITHDRAWN` only follows a void of excess
 * cash; Ticket 36's `COMPLETED` is an approval whose Refund was recorded.
 */
export type RefundEntryState = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'COMPLETED';
/**
 * The evidence of one recorded Refund (Ticket 36 A5): the amount sent, the calendar date the money was handed back
 * (Asia/Dhaka), the staff-only reference and optional note, and who recorded it and when (`recordedBy` null once deleted).
 */
export type RefundRecord = {
  amount: string; refundedOn: string; reference: string; note: string | null; recordedBy: string | null; recordedAt: string;
};
/**
 * One refund request of the Refund section (Ticket 35 A7, Ticket 36 A5): `customerReason` only for a `CUSTOMER` request;
 * `approvedAmount` exactly when `APPROVED` or `COMPLETED`; `decisionReason` when approved, completed or rejected;
 * `decidedBy` is a staff username, null while pending or once the user is deleted; `refund` exactly when `COMPLETED`.
 */
export type RefundEntry = {
  id: string; source: RefundSource; state: RefundEntryState; requestedAmount: string; customerReason: string | null;
  requestedAt: string; approvedAmount: string | null; decisionReason: string | null; decidedBy: string | null;
  decidedAt: string | null; refund: RefundRecord | null;
};
/**
 * The detail's `payment` (Ticket 42 C4, D12): `collected` is the one active entry's amount or `0.00`, `excess` what it
 * exceeds `payable` by, and `collections` every entry oldest first (at most one is active, not voided). Ticket 35 A7 adds
 * `refunded` (completed refunds), `openRefund` and `refundable` (section 5.2), `minApproval` (the lowest amount the open
 * request may be approved or recorded for, null with none open), `ownOrder` (the viewer placed this Order) and every
 * `refunds` request oldest first.
 */
export type StaffPayment = {
  method: 'COD'; state: PaymentState; payable: string; collected: string; excess: string; collections: CollectionEntry[];
  refunded: string; openRefund: string; refundable: string; minApproval: string | null; ownOrder: boolean;
  refunds: RefundEntry[];
};
export type StaffOrderDetail = {
  id: string; trackingNumber: string; version: number;
  /** Ticket 39: 1 as placed, otherwise one more than the number of `revisions`. */
  revision: number;
  orderType: OrderType; status: OrderStatus; review: ReviewState;
  payment: StaffPayment; placedAt: string; lines: StaffOrderLine[]; summary: RevisedSummary;
  delivery: CheckoutAddress; history: StaffOrderEvent[];
  /** Ticket 39: the accepted revisions, oldest first; empty for an Order never revised. */
  revisions: StaffOrderRevision[];
  /** Ticket 37: the review decisions, oldest first; empty when none. */
  reviews: StaffOrderReview[];
  /** Ticket 40 D19: null until Mark ready. */
  deliveryPerson: StaffDeliveryPerson | null;
  /** Ticket 40 D19: every assignment, oldest first; empty before Mark ready. */
  assignments: StaffOrderAssignment[];
  /** Ticket 43: null until a Cancellation Request is recorded. */
  cancellationRequest: CancellationRequest | null;
  /** Ticket 45: a guest Order's current credential version; null for an account Order. */
  guestAccess: { credentialVersion: number } | null;
};
/** A detail read: the Order, or `notFound` for a malformed id or a `404`. */
export type StaffOrderDetailResult = { kind: 'found'; order: StaffOrderDetail } | { kind: 'notFound' };
/** One eligible delivery person of the picker (Ticket 40 §4.2). */
export type DeliveryPersonOption = { id: string; username: string };
/** The picker's list: at most 200 people by username; `totalItems` counts every eligible person (D17). */
export type DeliveryPeople = { items: DeliveryPersonOption[]; totalItems: number };

export type RegenerationMethod = 'PRODUCTS' | 'ADDRESS' | 'CALLBACK' | 'OTHER';
export type RegenerationOutcome = 'VERIFIED' | 'NOT_VERIFIED';
/** A guest password regeneration command (Ticket 45 plan D2); `note` is the stripped reason, at most 500 characters. */
export type GuestPasswordCommand = {
  commandId: string; credentialVersion: number; methods: RegenerationMethod[]; outcome: RegenerationOutcome; note: string;
};
/** The command's answer; `password` is the display form only in a fresh verified answer, otherwise null. */
export type GuestPasswordResult = {
  commandId: string; outcome: RegenerationOutcome; recordedAt: string; credentialVersion: number;
  password: string | null; replayed: boolean;
};

type Session = Pick<SessionClient, 'authenticatedFetch'>;

const path = '/api/staff/orders';
/**
 * Fifty lines whose stored name (160), generic name (200) and sale unit (80) are all 3-byte UTF-8 characters reach
 * about 74 KB; about 100 failed attempts of 500 three-byte characters add about 150 KB (Ticket 41 C14); 20 revisions
 * with a 500-unit note and 50 changes each add about 60 KB (Ticket 39). The detail bound is 512 KiB rather than
 * Ticket 33's 64 KiB. Ticket 35 refund requests add up to about 3.4 KB each (two 500-unit three-byte reasons, ids,
 * instants and names) with no count bound, so the same 512 KiB holds about 85 of them.
 */
const maxDetailBytes = 512 * 1024;
/** 200 people at up to about 210 bytes each (a 50-character username of 3-byte characters) is about 42 KB. */
const maxDeliveryPeopleBytes = 64 * 1024;
/** Every retry cycle adds up to three entries (Out, Failed, Out), so history is bounded far above the review cap. */
const maxHistoryEntries = 200;
const maxReviewEntries = 50;
/** Ticket 39 D12: an Order holds at most 20 revisions, so `revision` runs from 1 to 21. */
export const maxRevisions = 20;
/** Every reassignment adds one; generous so a busy Order still loads within the byte bound. */
const maxAssignments = 200;
/** D17: the picker lists at most this many people. */
const maxDeliveryPeople = 200;
const deliveryPeoplePath = '/api/staff/delivery-people';

/**
 * The History disclosure's lines (Ticket 37 §7.2, Ticket 40 §10.1, Ticket 39): status changes, review decisions, changes
 * of delivery person and revisions merged by time, oldest first. The first assignment is told by the `READY_FOR_DELIVERY` line ("to …"),
 * so only later assignments get their own line. On an equal time (a rejection and its cancellation share one) the
 * review decision comes first and an assignment follows the status change. Pure.
 */
export function staffOrderTimeline(order: Pick<StaffOrderDetail, 'history' | 'reviews' | 'assignments' | 'revisions'>)
  : StaffOrderTimelineEntry[] {
  const [first, ...changes] = order.assignments;
  const entries: StaffOrderTimelineEntry[] = [
    ...order.reviews.map((entry) => ({ kind: 'review' as const, entry })),
    ...order.history.map((entry) => entry.status === 'READY_FOR_DELIVERY'
      ? { kind: 'status' as const, entry, deliveryPerson: first?.deliveryPerson ?? null }
      : { kind: 'status' as const, entry }),
    ...changes.map((entry) => ({ kind: 'assignment' as const, entry })),
    ...order.revisions.map((entry) => ({ kind: 'revision' as const, entry })),
  ];
  // A stable sort keeps each list's own order and, on a tie, reviews, then status changes, assignments, then revisions.
  return entries.sort((a, b) => compareInstants(a.entry.at, b.entry.at));
}

/** Compares two ISO-8601 instants to the microsecond the API prints (`Date.parse` keeps only milliseconds). */
function compareInstants(a: string, b: string): number {
  const fraction = (value: string) => Number((/\.(\d+)/.exec(value)?.[1] ?? '').padEnd(9, '0').slice(3, 9));
  return (Date.parse(a) - Date.parse(b)) || (fraction(a) - fraction(b));
}

/**
 * The staff chip class of a fulfillment status (the chip holds its text, so status is not shown by color alone); the
 * two delivery statuses use the design's brand chip (`staff-orders.html`), Delivered success and a failed delivery
 * danger (Ticket 41 D20); Returned stays the neutral chip.
 */
export function statusChipClass(status: OrderStatus): string {
  if (status === 'READY_FOR_DELIVERY' || status === 'OUT_FOR_DELIVERY') return 'chip chip-brand';
  if (status === 'DELIVERED') return 'chip chip-success';
  return status === 'CONFIRMED' ? 'chip chip-info' : status === 'CANCELLED' || status === 'FAILED_DELIVERY' ? 'chip chip-danger'
    : 'chip';
}

/** The staff chip class of a review state (the detail shows no chip for `NOT_REQUIRED`). */
export function reviewChipClass(review: ReviewState): string {
  return review === 'PENDING' ? 'chip chip-warn' : review === 'APPROVED' ? 'chip chip-success'
    : review === 'REJECTED' ? 'chip chip-danger' : 'chip';
}

/** A free-text note or reason the shared note check accepts (1–500 UTF-16 code units after strip). */
const reasonOk = (value: unknown): value is string => typeof value === 'string' && noteProblem(value) === null;
const isOrderType = (value: unknown): value is OrderType => value === 'GUEST' || value === 'ACCOUNT';
const isReviewState = (value: unknown): value is ReviewState =>
  value === 'NOT_REQUIRED' || value === 'PENDING' || value === 'APPROVED' || value === 'REJECTED';
const isOutcome = (value: unknown): value is RegenerationOutcome => value === 'VERIFIED' || value === 'NOT_VERIFIED';
const isVersion = (value: unknown): value is number => isCount(value, 1) && value <= 2_147_483_647;
const guestPasswordPattern = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;
const commandIdPattern = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** `guestAccess` (plan D9): exactly `{credentialVersion}` for a guest Order, `null` for an account Order. */
function projectGuestAccess(value: unknown, orderType: OrderType): StaffOrderDetail['guestAccess'] | undefined {
  if (orderType === 'ACCOUNT') return value === null ? null : undefined;
  return keys(value, ['credentialVersion']) && isVersion(value.credentialVersion)
    ? { credentialVersion: value.credentialVersion } : undefined;
}

/** A queue page (plan §4.2): exact keys, at most `size` items, each with known enums, `COD` and a 2-decimal total. */
export function projectStaffOrderPage(body: unknown): StaffOrderPage | undefined {
  if (!keys(body, ['items', 'page', 'size', 'totalItems']) || !isCount(body.page) || !isCount(body.size, 1)
    || !isCount(body.totalItems) || !Array.isArray(body.items) || body.items.length > body.size) return undefined;
  const items: StaffOrderItem[] = [];
  for (const item of body.items) {
    if (!keys(item, ['id', 'trackingNumber', 'placedAt', 'orderType', 'status', 'cancellationRequested', 'review',
      'paymentMethod', 'total']) || !isOrderId(item.id) || !isTrackingNumber(item.trackingNumber) || !isInstant(item.placedAt)
      || !isOrderType(item.orderType) || !isOrderStatus(item.status) || typeof item.cancellationRequested !== 'boolean'
      || (item.cancellationRequested && item.status !== 'OUT_FOR_DELIVERY' && item.status !== 'FAILED_DELIVERY')
      || !isReviewState(item.review) || item.paymentMethod !== 'COD' || !isMoney(item.total)) return undefined;
    items.push({
      id: item.id, trackingNumber: item.trackingNumber, placedAt: item.placedAt, orderType: item.orderType,
      status: item.status, cancellationRequested: item.cancellationRequested, review: item.review, paymentMethod: 'COD',
      total: item.total,
    });
  }
  return { items, page: body.page, size: body.size, totalItems: body.totalItems };
}

function projectLine(line: unknown): StaffOrderLine | undefined {
  if (!keys(line, ['line', 'name', 'genericName', 'saleUnit', 'quantity', 'originalQuantity', 'unitPrice', 'lineTotal',
    'originalLineTotal', 'requiresReview']) || !isCount(line.line, 1) || line.line > 50 || !boundedText(line.name, 160)
    || (line.genericName !== null && !boundedText(line.genericName, 200)) || !boundedText(line.saleUnit, 80)
    || !revisedQuantityFits(line.quantity, line.originalQuantity, line.lineTotal) || !isMoney(line.unitPrice)
    || !isMoney(line.lineTotal) || !isMoney(line.originalLineTotal) || typeof line.requiresReview !== 'boolean') return undefined;
  return {
    line: line.line, name: line.name, genericName: line.genericName, saleUnit: line.saleUnit,
    quantity: line.quantity as number, originalQuantity: line.originalQuantity as number, unitPrice: line.unitPrice,
    lineTotal: line.lineTotal, originalLineTotal: line.originalLineTotal, requiresReview: line.requiresReview,
  };
}

/**
 * A revision entry (Ticket 39 §4.2): exact keys, the expected number, an instant, a bounded actor or null, a note the shared
 * note check accepts and 1–50 changes of distinct lines that exist on the Order, each lowering its line (`to < from`).
 */
function projectRevision(entry: unknown, expected: number, lines: number[]): StaffOrderRevision | undefined {
  if (!keys(entry, ['revision', 'at', 'actor', 'note', 'changes']) || entry.revision !== expected || !isInstant(entry.at)
    || (entry.actor !== null && !boundedText(entry.actor, 50)) || typeof entry.note !== 'string'
    || noteProblem(entry.note) !== null || !Array.isArray(entry.changes) || entry.changes.length < 1
    || entry.changes.length > 50) return undefined;
  const changes: StaffOrderRevisionChange[] = [];
  for (const change of entry.changes) {
    if (!keys(change, ['line', 'from', 'to']) || !isCount(change.line, 1) || !lines.includes(change.line)
      || !isCount(change.from, 1) || change.from > 99 || !isCount(change.to) || change.to >= change.from
      || (changes.length > 0 && change.line <= changes[changes.length - 1].line)) return undefined;
    changes.push({ line: change.line, from: change.from, to: change.to });
  }
  return { revision: expected, at: entry.at, actor: entry.actor as string | null, note: entry.note, changes };
}

/**
 * A review entry (Ticket 37 §4.3): exact keys, a known decision, a revision from 1, an instant, a bounded actor and a
 * reason exactly on a rejection that the D10 client check accepts (1–500 UTF-16 code units after strip, no control
 * character but a line feed).
 */
function projectReview(entry: unknown): StaffOrderReview | undefined {
  if (!keys(entry, ['decision', 'contentsRevision', 'at', 'actor', 'reason'])
    || (entry.decision !== 'APPROVED' && entry.decision !== 'REJECTED') || !isVersion(entry.contentsRevision)
    || !isInstant(entry.at) || (entry.actor !== null && !boundedText(entry.actor, 50))) return undefined;
  if (entry.decision === 'APPROVED' ? entry.reason !== null
    : typeof entry.reason !== 'string' || noteProblem(entry.reason) !== null) return undefined;
  return {
    decision: entry.decision, contentsRevision: entry.contentsRevision, at: entry.at, actor: entry.actor,
    reason: entry.reason as string | null,
  };
}

/**
 * Whether the detail's `review` agrees with its decisions and status (D2): `NOT_REQUIRED` has no decision, `APPROVED`
 * has an approval, and `REJECTED` is a Cancelled Order whose last decision is the rejection.
 */
function reviewAgrees(review: ReviewState, status: OrderStatus, reviews: StaffOrderReview[]): boolean {
  // Review derivation stays on the placement snapshot (Ticket 39 D9): a revision that removes every flagged line leaves
  // the review PENDING, so a flagged Order never becomes NOT_REQUIRED and "NOT_REQUIRED has no decision" still holds.
  if (review === 'NOT_REQUIRED') return reviews.length === 0;
  if (review === 'APPROVED') return reviews.some((entry) => entry.decision === 'APPROVED');
  if (review === 'REJECTED') return status === 'CANCELLED' && reviews.at(-1)?.decision === 'REJECTED';
  return true;
}

/** An assignment entry (Ticket 40 §4.3): exact keys, an instant, and bounded usernames or null. */
function projectAssignment(entry: unknown): StaffOrderAssignment | undefined {
  if (!keys(entry, ['deliveryPerson', 'at', 'actor']) || !isInstant(entry.at)
    || (entry.deliveryPerson !== null && !boundedText(entry.deliveryPerson, 50))
    || (entry.actor !== null && !boundedText(entry.actor, 50))) return undefined;
  return { deliveryPerson: entry.deliveryPerson as string | null, at: entry.at, actor: entry.actor as string | null };
}

/**
 * `cancellationRequest` (Ticket 43 D10): null, or exactly `{reason, note, at, actor, outcome, notes}` for an Order that went
 * Out (Out, Failed, Delivered or Returned): a known reason, notes the shared note check accepts, an `outcome` that agrees
 * with the status (D5: null while Out or Failed, else the status) and at most 20 coordination notes `{note, at, actor}`.
 */
function projectCancellationRequest(value: unknown, status: OrderStatus): CancellationRequest | null | undefined {
  if (value === null) return null;
  const outcome = status === 'DELIVERED' || status === 'RETURNED' ? status : null;
  const wentOut = outcome !== null || status === 'OUT_FOR_DELIVERY' || status === 'FAILED_DELIVERY';
  if (!wentOut || !keys(value, ['reason', 'note', 'at', 'actor', 'outcome', 'notes'])
    || !cancellationReasons.includes(value.reason as CancellationReason) || !reasonOk(value.note) || !isInstant(value.at)
    || (value.actor !== null && !boundedText(value.actor, 50))
    || value.outcome !== outcome || !Array.isArray(value.notes) || value.notes.length > maxCoordinationNotes) return undefined;
  const notes: CoordinationNote[] = [];
  for (const entry of value.notes) {
    if (!keys(entry, ['note', 'at', 'actor']) || !reasonOk(entry.note) || !isInstant(entry.at)
      || (entry.actor !== null && !boundedText(entry.actor, 50))) return undefined;
    notes.push({ note: entry.note, at: entry.at, actor: entry.actor as string | null });
  }
  return {
    reason: value.reason as CancellationReason, note: value.note, at: value.at, actor: value.actor as string | null, outcome, notes,
  };
}

/** The statuses that always have an assignee (Ticket 40 D19, Ticket 41 D9): Ready and every post-dispatch status. */
const assigned: readonly OrderStatus[] = ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'DELIVERED', 'RETURNED'];

/**
 * `deliveryPerson` (Ticket 40 D19): null exactly while nothing was assigned, else exactly `{username, eligible}`; an
 * Order that is Ready, Out, Failed, Delivered or Returned always has one.
 */
function projectDeliveryPerson(value: unknown, status: OrderStatus, assignments: number)
  : StaffDeliveryPerson | null | undefined {
  if (value === null) return assignments === 0 && !assigned.includes(status) ? null : undefined;
  return assignments > 0 && keys(value, ['username', 'eligible']) && boundedText(value.username, 50)
    && typeof value.eligible === 'boolean' ? { username: value.username, eligible: value.eligible } : undefined;
}

/**
 * A History entry (Ticket 41 D11, Ticket 38 §4.4): exact keys, a known status, an instant, a bounded actor, a boolean
 * `byCustomer` (only on a `CANCELLED` entry with no actor and no note) and a `note` that is a string the shared note
 * check accepts exactly on a `FAILED_DELIVERY` entry, a string or null on a `CANCELLED` entry, and null otherwise.
 */
function projectEvent(entry: unknown): StaffOrderEvent | undefined {
  if (!keys(entry, ['status', 'at', 'actor', 'note', 'byCustomer']) || !isOrderStatus(entry.status) || !isInstant(entry.at)
    || (entry.actor !== null && !boundedText(entry.actor, 50)) || typeof entry.byCustomer !== 'boolean') return undefined;
  if (entry.byCustomer && (entry.status !== 'CANCELLED' || entry.actor !== null || entry.note !== null)) return undefined;
  const noted = entry.status === 'FAILED_DELIVERY' || (entry.status === 'CANCELLED' && entry.note !== null);
  if (noted ? typeof entry.note !== 'string' || noteProblem(entry.note) !== null : entry.note !== null) return undefined;
  return { status: entry.status, at: entry.at, actor: entry.actor, note: entry.note as string | null, byCustomer: entry.byCustomer };
}

/** The 2-decimal money string of whole minor units (not negative). */
export function minorMoney(units: bigint): string {
  return `${units / 100n}.${String(units % 100n).padStart(2, '0')}`;
}

/** A collection entry (Ticket 42 C4): exact keys, a positive amount, instants, bounded users, and void fields that go together. */
function projectCollectionEntry(entry: unknown): CollectionEntry | undefined {
  if (!keys(entry, ['amount', 'collectedAt', 'recordedAt', 'actor', 'note', 'voidedAt', 'voidedBy', 'voidReason'])
    || !isMoney(entry.amount) || moneyMinor(entry.amount) === 0n || !isInstant(entry.collectedAt)
    || !isInstant(entry.recordedAt) || (entry.actor !== null && !boundedText(entry.actor, 50))
    || (entry.note !== null && (typeof entry.note !== 'string' || noteProblem(entry.note) !== null))) return undefined;
  if (entry.voidedAt !== null
    ? !isInstant(entry.voidedAt) || typeof entry.voidReason !== 'string' || noteProblem(entry.voidReason) !== null
      || (entry.voidedBy !== null && !boundedText(entry.voidedBy, 50))
    : entry.voidedBy !== null || entry.voidReason !== null) return undefined;
  return {
    amount: entry.amount, collectedAt: entry.collectedAt, recordedAt: entry.recordedAt, actor: entry.actor as string | null,
    note: entry.note as string | null, voidedAt: entry.voidedAt as string | null, voidedBy: entry.voidedBy as string | null,
    voidReason: entry.voidReason as string | null,
  };
}

const refundStates: readonly unknown[] = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'COMPLETED'];

/** The longest reference, in UTF-16 code units after stripping (Ticket 36 D8). */
export const referenceMaxLength = 100;
/** Any control character or line/paragraph separator (a reference is one line) and an unpaired surrogate. */
const referenceControlPattern = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\uD800-\uDFFF]/u;

/** Why a typed reference would be refused (Ticket 36 D8), or null when the server accepts its stripped form. Pure. */
export function referenceProblem(text: string): 'required' | 'tooLong' | 'control' | null {
  const stripped = javaStrip(text);
  if (stripped === '') return 'required';
  if (stripped.length > referenceMaxLength) return 'tooLong';
  return referenceControlPattern.test(stripped) ? 'control' : null;
}

/**
 * A recorded Refund (Ticket 36 A5): exact keys, an amount above zero, a calendar date, a stored reference and an optional
 * note the client checks accept, a bounded recorder and an instant; otherwise undefined.
 */
function projectRefundRecord(value: unknown): RefundRecord | undefined {
  if (!keys(value, ['amount', 'refundedOn', 'reference', 'note', 'recordedBy', 'recordedAt'])
    || !isMoney(value.amount) || moneyMinor(value.amount) === 0n || !isCalendarDate(value.refundedOn)
    || typeof value.reference !== 'string' || referenceProblem(value.reference) !== null
    || (value.note !== null && !reasonOk(value.note)) || (value.recordedBy !== null && !boundedText(value.recordedBy, 50))
    || !isInstant(value.recordedAt) || value.refundedOn > dhakaDateValue(value.recordedAt)) return undefined;
  return {
    amount: value.amount, refundedOn: value.refundedOn, reference: value.reference, note: value.note as string | null,
    recordedBy: value.recordedBy as string | null, recordedAt: value.recordedAt,
  };
}

/**
 * One refund request (Ticket 35 A7, Ticket 36 A5): exact keys and fields that agree with `state` and `source` (a reason
 * only on a `CUSTOMER` request, an approved amount exactly when `APPROVED` or `COMPLETED`, a decision reason when approved,
 * completed or rejected, `decidedAt` exactly when not pending, `WITHDRAWN` only for excess cash, `refund` exactly when
 * `COMPLETED` and then no larger than the approval); otherwise undefined.
 */
function projectRefundEntry(entry: unknown): RefundEntry | undefined {
  if (!keys(entry, ['id', 'source', 'state', 'requestedAmount', 'customerReason', 'requestedAt', 'approvedAmount',
    'decisionReason', 'decidedBy', 'decidedAt', 'refund']) || !isOrderId(entry.id)
    || (entry.source !== 'CUSTOMER' && entry.source !== 'COLLECTION_EXCESS') || !refundStates.includes(entry.state)
    || !isMoney(entry.requestedAmount) || moneyMinor(entry.requestedAmount) === 0n || !isInstant(entry.requestedAt)
    || (entry.approvedAmount !== null && (!isMoney(entry.approvedAmount) || moneyMinor(entry.approvedAmount) === 0n))
    || (entry.decisionReason !== null && !reasonOk(entry.decisionReason))
    || (entry.decidedBy !== null && !boundedText(entry.decidedBy, 50))
    || (entry.decidedAt !== null && !isInstant(entry.decidedAt))) return undefined;
  const state = entry.state as RefundEntryState;
  const refund = entry.refund === null ? null : projectRefundRecord(entry.refund);
  if (refund === undefined || (state === 'COMPLETED') !== (refund !== null)
    || (refund !== null && (entry.approvedAmount === null || moneyMinor(refund.amount) > moneyMinor(entry.approvedAmount as string)))) {
    return undefined;
  }
  if ((entry.source === 'CUSTOMER' ? !reasonOk(entry.customerReason) : entry.customerReason !== null)
    || (state === 'APPROVED' || state === 'COMPLETED') !== (entry.approvedAmount !== null)
    || (state === 'APPROVED' || state === 'REJECTED' || state === 'COMPLETED') !== (entry.decisionReason !== null)
    || (state === 'PENDING_REVIEW') !== (entry.decidedAt === null)
    || (state === 'PENDING_REVIEW' && entry.decidedBy !== null)
    || (state === 'WITHDRAWN' && entry.source !== 'COLLECTION_EXCESS')) return undefined;
  return {
    id: entry.id, source: entry.source, state, requestedAmount: entry.requestedAmount,
    customerReason: entry.customerReason as string | null, requestedAt: entry.requestedAt,
    approvedAmount: entry.approvedAmount as string | null, decisionReason: entry.decisionReason as string | null,
    decidedBy: entry.decidedBy as string | null, decidedAt: entry.decidedAt as string | null, refund,
  };
}

/**
 * The refund half of `payment` (Ticket 35 A7, Ticket 36 A5, section 5.2), in minor units: at most one open request;
 * `refunded` (R) is the sum of the recorded Refunds and at most `collected` (C); `openRefund` and `refundable` equal what
 * the rules give, cap = max(0, C - R), open = the approved amount or the smaller of a pending request and the cap;
 * `minApproval` null exactly when nothing is open, else, with the unreturned excess U = max(0, `excess` - R): for a pending
 * request between one paisa and the larger of one paisa and the cap, and the one paisa unless the request is the customer's
 * and it equals U; for an approved one the larger of one paisa and the smaller of U and the approval; `ownOrder` a boolean.
 * Otherwise undefined.
 */
function projectRefunds(value: Record<string, unknown>, collected: bigint, excess: bigint)
  : Pick<StaffPayment, 'refunded' | 'openRefund' | 'refundable' | 'minApproval' | 'ownOrder' | 'refunds'> | undefined {
  if (!isMoney(value.refunded) || !isMoney(value.openRefund) || !isMoney(value.refundable)
    || (value.minApproval !== null && !isMoney(value.minApproval)) || typeof value.ownOrder !== 'boolean'
    || !Array.isArray(value.refunds)) return undefined;
  const parsed = value.refunds.map(projectRefundEntry);
  if (parsed.some((entry) => !entry)) return undefined;
  const refunds = parsed as RefundEntry[];
  const open = refunds.filter((entry) => entry.state === 'PENDING_REVIEW' || entry.state === 'APPROVED');
  if (open.length > 1) return undefined;
  const refunded = refunds.reduce((sum, entry) => sum + (entry.refund ? moneyMinor(entry.refund.amount) : 0n), 0n);
  if (moneyMinor(value.refunded) !== refunded || refunded > collected) return undefined;
  const unreturned = excess > refunded ? excess - refunded : 0n;
  const cap = collected - refunded;
  const [current] = open;
  const owed = !current ? 0n : current.state === 'APPROVED' ? moneyMinor(current.approvedAmount as string)
    : (moneyMinor(current.requestedAmount) < cap ? moneyMinor(current.requestedAmount) : cap);
  if (moneyMinor(value.openRefund) !== owed || moneyMinor(value.refundable) !== (cap > owed ? cap - owed : 0n)) return undefined;
  if (!current) {
    if (value.minApproval !== null) return undefined;
  } else {
    if (value.minApproval === null) return undefined;
    const floor = moneyMinor(value.minApproval);
    if (current.state === 'APPROVED') {
      const approved = moneyMinor(current.approvedAmount as string);
      const wanted = unreturned < approved ? unreturned : approved;
      if (floor !== (wanted > 1n ? wanted : 1n)) return undefined;
    } else if (floor < 1n || floor > (cap > 1n ? cap : 1n) || (floor !== 1n && (current.source !== 'CUSTOMER' || floor !== unreturned))) {
      return undefined;
    }
  }
  return {
    refunded: value.refunded, openRefund: value.openRefund, refundable: value.refundable,
    minApproval: value.minApproval, ownOrder: value.ownOrder, refunds,
  };
}

/**
 * `payment` (Ticket 42 C4, D12 and Ticket 35 A7): exact keys, `COD`, at most one active entry, `collected` equal to its
 * amount (or zero), `excess` equal to what it exceeds `payable` by and `state` agreeing, all compared in minor units,
 * then a consistent refund half (`projectRefunds`); otherwise undefined.
 */
function projectPayment(value: unknown): StaffPayment | undefined {
  if (!keys(value, ['method', 'state', 'payable', 'collected', 'excess', 'collections', 'refunded', 'openRefund',
    'refundable', 'minApproval', 'ownOrder', 'refunds']) || value.method !== 'COD'
    || (value.state !== 'NOT_COLLECTED' && value.state !== 'COLLECTED') || !isMoney(value.payable)
    || !isMoney(value.collected) || !isMoney(value.excess) || !Array.isArray(value.collections)) return undefined;
  const entries = value.collections.map(projectCollectionEntry);
  if (entries.some((entry) => !entry)) return undefined;
  const collections = entries as CollectionEntry[];
  const active = collections.filter((entry) => entry.voidedAt === null);
  const collected = active.length === 1 ? moneyMinor(active[0].amount) : 0n;
  const payable = moneyMinor(value.payable);
  const excess = collected > payable ? collected - payable : 0n;
  if (active.length > 1 || (value.state === 'COLLECTED') !== (active.length === 1)
    || moneyMinor(value.collected) !== collected || moneyMinor(value.excess) !== excess) return undefined;
  const refunds = projectRefunds(value, collected, excess);
  if (!refunds) return undefined;
  return {
    method: 'COD', state: value.state, payable: value.payable, collected: value.collected, excess: value.excess, collections,
    ...refunds,
  };
}

/**
 * The staff detail (plan §4.3): exact keys at every level, known enums, a consistent `payment` (Ticket 42), 1–50 lines, the
 * Order's own delivery snapshot, a history of 1–200 entries that starts with the placement, a `review` that agrees
 * with the decisions and status, and Ticket 40's assignee and assignments; otherwise undefined.
 */
export function projectStaffOrderDetail(body: unknown): StaffOrderDetail | undefined {
  if (!keys(body, ['id', 'trackingNumber', 'version', 'revision', 'orderType', 'status', 'review', 'payment', 'placedAt',
    'lines', 'summary', 'delivery', 'history', 'revisions', 'reviews', 'deliveryPerson', 'assignments', 'cancellationRequest',
    'guestAccess'])
    || !isOrderId(body.id) || !isTrackingNumber(body.trackingNumber) || !isCount(body.version)
    || !isCount(body.revision, 1) || body.revision > maxRevisions + 1 || !Array.isArray(body.revisions)
    || body.revisions.length !== body.revision - 1 || !isOrderType(body.orderType) || !isOrderStatus(body.status) || !isReviewState(body.review)
    || !isInstant(body.placedAt) || !Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 50
    || !Array.isArray(body.history)
    || body.history.length < 1 || body.history.length > maxHistoryEntries || !Array.isArray(body.reviews)
    || body.reviews.length > maxReviewEntries || !Array.isArray(body.assignments)
    || body.assignments.length > maxAssignments) return undefined;
  const lines = body.lines.map(projectLine);
  const history = body.history.map(projectEvent);
  const reviews = body.reviews.map(projectReview);
  const payment = projectPayment(body.payment);
  const summary = projectRevisedSummary(body.summary);
  const delivery = projectDelivery(body.delivery);
  const guestAccess = projectGuestAccess(body.guestAccess, body.orderType);
  const lineNumbers = lines.map((line) => line?.line ?? 0);
  const revisions = body.revisions.map((entry, index) => projectRevision(entry, index + 2, lineNumbers));
  const assignments = body.assignments.map(projectAssignment);
  const deliveryPerson = projectDeliveryPerson(body.deliveryPerson, body.status, assignments.length);
  const cancellationRequest = projectCancellationRequest(body.cancellationRequest, body.status);
  if (!payment || payment.payable !== summary?.total || lines.some((line) => !line) || history.some((entry) => !entry) || history[0]?.status !== 'PLACED'
    || new Set(lineNumbers).size !== lineNumbers.length || revisions.some((entry) => !entry)
    || reviews.some((entry) => !entry) || !summary || !delivery || guestAccess === undefined
    || assignments.some((entry) => !entry) || deliveryPerson === undefined
    || cancellationRequest === undefined || !reviewAgrees(body.review, body.status, reviews as StaffOrderReview[])) return undefined;
  return {
    id: body.id, trackingNumber: body.trackingNumber, version: body.version, revision: body.revision,
    orderType: body.orderType, status: body.status, review: body.review, payment, placedAt: body.placedAt,
    lines: lines as StaffOrderLine[], summary, delivery, history: history as StaffOrderEvent[],
    revisions: revisions as StaffOrderRevision[], reviews: reviews as StaffOrderReview[], deliveryPerson, assignments: assignments as StaffOrderAssignment[],
    cancellationRequest, guestAccess,
  };
}

/**
 * A regeneration answer (plan section 4): exact keys, a known outcome, and a password only in a fresh `VERIFIED`
 * answer, in the generated display form; otherwise undefined.
 */
export function projectGuestPasswordResult(body: unknown): GuestPasswordResult | undefined {
  if (!keys(body, ['commandId', 'outcome', 'recordedAt', 'credentialVersion', 'password', 'replayed'])
    || typeof body.commandId !== 'string' || !commandIdPattern.test(body.commandId) || !isOutcome(body.outcome)
    || !isInstant(body.recordedAt) || !isVersion(body.credentialVersion) || typeof body.replayed !== 'boolean')
    return undefined;
  const fresh = body.outcome === 'VERIFIED' && !body.replayed;
  const password = typeof body.password === 'string' && guestPasswordPattern.test(body.password) ? body.password : null;
  if (fresh ? password === null : body.password !== null) return undefined;
  return {
    commandId: body.commandId, outcome: body.outcome, recordedAt: body.recordedAt,
    credentialVersion: body.credentialVersion, password, replayed: body.replayed,
  };
}

/**
 * The picker's list (Ticket 40 §4.2, D17): exact keys, at most 200 people with lower-case ids and bounded usernames
 * (shown in the server's username order), and a `totalItems` of at least the count (every person while under the
 * cap); otherwise undefined.
 */
export function projectDeliveryPeople(body: unknown): DeliveryPeople | undefined {
  if (!keys(body, ['items', 'totalItems']) || !Array.isArray(body.items) || body.items.length > maxDeliveryPeople
    || !isCount(body.totalItems) || body.totalItems < body.items.length
    || (body.totalItems <= maxDeliveryPeople && body.totalItems !== body.items.length)) return undefined;
  const items: DeliveryPersonOption[] = [];
  for (const person of body.items) {
    if (!keys(person, ['id', 'username']) || !isOrderId(person.id) || !boundedText(person.username, 50)) return undefined;
    items.push({ id: person.id, username: person.username });
  }
  return { items, totalItems: body.totalItems };
}

/**
 * Whether `item` belongs on the `filter` tab: its status, for `REVIEW` a pending review of an open Order (D12), and for
 * `CASH_TO_RECORD` a Delivered Order (Ticket 42 W9: the tab's name is no status).
 */
function onTab(item: StaffOrderItem, filter: StaffOrderFilter): boolean {
  // The list item carries no message or refund state, so the server's `messages=FAILED` and `refund` filters are trusted.
  if (filter === 'ALL' || filter === 'MESSAGES' || filter === 'REFUNDS' || filter === 'REFUNDS_TO_SEND') return true;
  if (filter === 'CASH_TO_RECORD') return item.status === 'DELIVERED';
  if (filter === 'REVIEW') return item.review === 'PENDING' && item.status !== 'CANCELLED';
  return item.status === filter;
}

const queueFilters: readonly string[] = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'FAILED_DELIVERY', 'REVIEW', 'CASH_TO_RECORD',
  'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES', 'ALL'];

/**
 * The tab a `/staff/orders?tab=` address names (Ticket 48 D16): the value only when it is exactly one upper-case filter name, else
 * `PLACED`. An array (a repeated parameter), an unknown, lower-case or empty value is not a tab.
 */
export function staffOrderFilterParam(value: string | string[] | undefined): StaffOrderFilter {
  return typeof value === 'string' && queueFilters.includes(value) ? value as StaffOrderFilter : 'PLACED';
}

/**
 * `GET /api/staff/orders?status={status}&page={page}`, `?review=PENDING&page={page}` for `REVIEW`,
 * `?collection=DUE&page={page}` for `CASH_TO_RECORD`, `?refund=PENDING&page={page}` for `REFUNDS`,
 * `?refund=APPROVED&page={page}` for `REFUNDS_TO_SEND`, `?messages=FAILED&page={page}` for `MESSAGES`, or neither key
 * for `ALL`. The count and the page are read in one snapshot, so the item count must agree with `totalItems`, and a
 * filtered page lists only its tab's Orders.
 */
export function loadStaffOrderPage(session: Session, filter: StaffOrderFilter, page: number): Promise<StaffOrderPage> {
  const query = filter === 'ALL' ? `?page=${page}`
    : filter === 'REVIEW' ? `?review=PENDING&page=${page}` : filter === 'CASH_TO_RECORD' ? `?collection=DUE&page=${page}`
      : filter === 'REFUNDS' ? `?refund=PENDING&page=${page}` : filter === 'REFUNDS_TO_SEND' ? `?refund=APPROVED&page=${page}`
        : filter === 'MESSAGES' ? `?messages=FAILED&page=${page}` : `?status=${filter}&page=${page}`;
  return session.authenticatedFetch(`${path}${query}`, { method: 'GET' }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const loaded = projectStaffOrderPage(await readJsonResponse(response));
    if (!loaded || loaded.page !== page
      || loaded.items.length !== Math.min(loaded.size, Math.max(0, loaded.totalItems - page * loaded.size))
      || loaded.items.some((item) => !onTab(item, filter))) throw invalidResponse(response.status);
    return loaded;
  });
}

/** Reads a detail or command answer for `orderId`: a `200` detail of that Order, or the bounded error. */
async function readDetail(response: Response, orderId: string): Promise<StaffOrderDetail> {
  if (response.status !== 200) throw await boundedError(response);
  const order = projectStaffOrderDetail(await readJsonResponse(response, maxDetailBytes));
  if (!order || order.id !== orderId) throw invalidResponse(response.status);
  return order;
}

/**
 * `GET /api/staff/orders/{orderId}`; a malformed id is `notFound` without a request. A `404` body is read to its end
 * (bounded, then discarded) so the request completes.
 */
export async function loadStaffOrderDetail(session: Session, orderId: string): Promise<StaffOrderDetailResult> {
  if (!isOrderId(orderId)) return { kind: 'notFound' };
  return session.authenticatedFetch(`${path}/${orderId}`, { method: 'GET' }, async (response) => {
    if (response.status === 404) {
      await boundedError(response);
      return { kind: 'notFound' };
    }
    return { kind: 'found', order: await readDetail(response, orderId) };
  });
}

/**
 * `POST /api/staff/orders/{orderId}/confirm` with exactly `{"version": n}`: the Confirmed detail, or the bounded error
 * (every refused confirm is `409 STALE_UPDATE`, plan D7). `orderId` is a loaded detail's id. Never retried here: a lost
 * answer may have committed.
 */
export function confirmStaffOrder(session: Session, orderId: string, version: number): Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/confirm`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/approve` with exactly `{"version": n}` (Ticket 37 D11): the approved detail, or the
 * bounded error (every refusal is `409 STALE_UPDATE`, D5). Never retried here: a lost answer may have committed.
 */
export function approveStaffOrder(session: Session, orderId: string, version: number): Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/approve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/reject` with exactly `{"version": n, "reason": "…"}`: the rejected (Cancelled)
 * detail, or the bounded error. `reason` is the caller's stripped reason that `noteProblem` accepted; the
 * server checks it again (D10). Never retried here.
 */
export function rejectStaffOrder(session: Session, orderId: string, version: number, reason: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/reject`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, reason }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/guest-password` with exactly the command (Ticket 45): its answer for this command
 * id, or the bounded error. Never retried here: the caller resends the same command after an uncertain failure, which
 * the server replays without the password.
 */
export function regenerateGuestPassword(session: Session, orderId: string, command: GuestPasswordCommand)
  : Promise<GuestPasswordResult> {
  const { commandId, credentialVersion, methods, outcome, note } = command;
  return session.authenticatedFetch(`${path}/${orderId}/guest-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commandId, credentialVersion, methods, outcome, note }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const result = projectGuestPasswordResult(await readJsonResponse(response));
    if (!result || result.commandId.toLowerCase() !== commandId.toLowerCase()) throw invalidResponse(response.status);
    return result;
  });
}

/** `GET /api/staff/delivery-people` (Ticket 40 §4.2): the eligible people for the picker, or the bounded error. */
export function loadDeliveryPeople(session: Session): Promise<DeliveryPeople> {
  return session.authenticatedFetch(deliveryPeoplePath, { method: 'GET' }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const people = projectDeliveryPeople(await readJsonResponse(response, maxDeliveryPeopleBytes));
    if (!people) throw invalidResponse(response.status);
    return people;
  });
}

/**
 * `POST /api/staff/orders/{orderId}/ready` with exactly `{"version": n, "deliveryPersonId": "…"}` (Ticket 40 D3): the
 * Ready detail, or the bounded error (every refusal is `409 STALE_UPDATE`, D11). Never retried here: a lost answer may
 * have committed.
 */
export function markReadyForDelivery(session: Session, orderId: string, version: number, deliveryPersonId: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/ready`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, deliveryPersonId }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/assignment` with exactly `{"version": n, "deliveryPersonId": "…"}` (Ticket 40 OD4):
 * the detail with the new assignee, or the bounded error. Never retried here.
 */
export function changeDeliveryPerson(session: Session, orderId: string, version: number, deliveryPersonId: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/assignment`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, deliveryPersonId }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/retry` with exactly `{"version": n, "deliveryPersonId": "…"}` (Ticket 41 D4, OD4):
 * the Out-for-delivery detail with the chosen assignee, or the bounded error (every refusal is `409 STALE_UPDATE`).
 * Never retried here: a lost answer may have committed.
 */
export function arrangeRetry(session: Session, orderId: string, version: number, deliveryPersonId: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/retry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, deliveryPersonId }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/returned` with exactly `{"version": n}` (Ticket 41 D4, D8): the Returned detail,
 * or the bounded error. Never retried here.
 */
export function recordReturn(session: Session, orderId: string, version: number): Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/returned`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/failed` with exactly `{"version": n, "note": "…"}` (Ticket 41 D4, OD3): the Failed
 * detail, or the bounded error. `note` is the caller's stripped note that `noteProblem` accepted; the server checks it
 * again (`400`). Never retried here.
 */
export function recordFailedAttempt(session: Session, orderId: string, version: number, note: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/failed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, note }),
  }, (response) => readDetail(response, orderId));
}

const amountPattern = /^(0|[1-9][0-9]{0,10})(\.[0-9]{1,2})?$/;

/**
 * The typed cash amount in minor units, or null when the server would refuse it (Ticket 42 C2: canonical digits, at most
 * 11 whole digits, at most 2 decimals, above zero). Surrounding spaces are refused, as the server refuses them (D5).
 */
export function collectionAmountMinor(typed: string): bigint | null {
  if (!amountPattern.test(typed)) return null;
  const minor = moneyMinor(typed);
  return minor > 0n ? minor : null;
}

/**
 * Why the note of a collection would be refused (Ticket 42 OD5, W9): an empty note is fine when the amount equals
 * `payable` or is no valid amount (the amount error shows instead), `required` when the amount differs; any other
 * note follows the shared note rule. Pure.
 */
export function collectionNoteProblem(amount: string, payable: string, note: string): ReturnType<typeof noteProblem> {
  if (javaStrip(note) !== '') return noteProblem(note);
  const minor = collectionAmountMinor(amount);
  return minor !== null && minor !== moneyMinor(payable) ? 'required' : null;
}

/** What a record carries besides the Order's version: `amount` as typed, `collectedAt` a whole-minute UTC instant. */
export type CollectionRecord = { amount: string; collectedAt: string; note: string | null };

/**
 * `POST /api/staff/orders/{orderId}/collection` with exactly `{"version", "amount", "collectedAt", "note"}` (Ticket 42 C2):
 * the detail with the collection, or the bounded error. `note` is the stripped note, or null only for an amount equal to
 * the Order total. Never retried here: a lost answer may have committed.
 */
export function recordCollection(session: Session, orderId: string, version: number, record: CollectionRecord)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/collection`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, amount: record.amount, collectedAt: record.collectedAt, note: record.note }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/collection/void` with exactly `{"version", "reason"}` (Ticket 42 C3): the detail with
 * the collection voided, or the bounded error. `reason` is the stripped reason. Never retried here.
 */
export function voidCollection(session: Session, orderId: string, version: number, reason: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/collection/void`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, reason }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/cancel` with exactly `{"version": n, "reason": "…"}` (Ticket 38 D4, D10): the
 * Cancelled detail, or the bounded error (every refusal is `409 STALE_UPDATE`; a bad reason is `400`). `reason` is the
 * caller's stripped reason that `noteProblem` accepted; the server checks it again. Never retried here.
 */
export function cancelStaffOrder(session: Session, orderId: string, version: number, reason: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/cancel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, reason }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/revise` with exactly `{"version": n, "changes": [{"line", "quantity"}], "note": "…"}`
 * (Ticket 39 D2): the revised detail, or the bounded error (a stale version, a closed status or a full revision cap is
 * `409 STALE_UPDATE`; a bad change or note is `400`). `changes` lists only the lowered lines, `note` is the caller's stripped
 * agreement note that `noteProblem` accepted; the server checks both again. Never retried here: a lost answer may have
 * committed.
 */
export function reviseStaffOrder(session: Session, orderId: string, version: number, changes: RevisionChange[], note: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/revise`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, changes: changes.map(({ line, quantity }) => ({ line, quantity })), note }),
  }, (response) => readDetail(response, orderId));
}

/**
 * Why a typed approval amount would be refused (Ticket 35 A3, D19, OD23), or null when the server accepts it: `invalid`
 * for anything but canonical digits above zero (Ticket 42 C2 rule), `belowFloor` under `floor` (the pending request's
 * `minApproval`) and `aboveCap` over `cap` (what is collected less completed refunds). `floor` and `cap` are money
 * strings. Pure.
 */
export function refundAmountProblem(amount: string, floor: string, cap: string): 'invalid' | 'belowFloor' | 'aboveCap' | null {
  const minor = collectionAmountMinor(amount);
  if (minor === null) return 'invalid';
  if (minor < moneyMinor(floor)) return 'belowFloor';
  return minor > moneyMinor(cap) ? 'aboveCap' : null;
}

/** A review decision: `amount` as typed (canonical, within the bounds) for `APPROVE` only; `reason` the stripped reason. */
export type RefundDecision = { outcome: 'APPROVE'; amount: string; reason: string } | { outcome: 'REJECT'; reason: string };

/**
 * `POST /api/staff/orders/{orderId}/refund/review` with exactly `{"version", "outcome", "amount"?, "reason"}` (Ticket 35 A3):
 * the detail with the decision, or the bounded error (`409 STALE_UPDATE` for a stale version or no pending request, `403`
 * for the Order's own customer, `400` for an amount outside the bounds). Never retried here: a lost answer may have
 * committed, and the caller rereads the detail (A9).
 */
export function reviewRefund(session: Session, orderId: string, version: number, decision: RefundDecision)
  : Promise<StaffOrderDetail> {
  const body = decision.outcome === 'APPROVE'
    ? { version, outcome: decision.outcome, amount: decision.amount, reason: decision.reason }
    : { version, outcome: decision.outcome, reason: decision.reason };
  return session.authenticatedFetch(`${path}/${orderId}/refund/review`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, (response) => readDetail(response, orderId));
}

/**
 * Why a typed record amount would be refused (Ticket 36 D5): the review's amount rule with `floor` (the open request's
 * `minApproval`) and `approved` as the cap, then `noteRequired` when the amount is below the approval and the note is
 * blank (the note says why the rest closes). Pure.
 */
export function refundRecordProblem(amount: string, floor: string, approved: string, note: string)
  : ReturnType<typeof refundAmountProblem> | 'noteRequired' {
  const problem = refundAmountProblem(amount, floor, approved);
  if (problem !== null) return problem;
  return (collectionAmountMinor(amount) as bigint) < moneyMinor(approved) && javaStrip(note) === '' ? 'noteRequired' : null;
}

/** A Refund to record: `amount` as typed (canonical), `refundedOn` a `YYYY-MM-DD` date, `reference` and `note` stripped (`note` null only for the whole approval). */
export type RefundRecordBody = { amount: string; refundedOn: string; reference: string; note: string | null };

/**
 * `POST /api/staff/orders/{orderId}/refund/record` with exactly `{"version", "amount", "refundedOn", "reference", "note"}`
 * (Ticket 36 A2): the detail with the Refund recorded, or the bounded error (`409 STALE_UPDATE` for a stale version or no
 * approved request, `403` for the Order's own customer, `400` for a value outside the bounds). Never retried here: a lost
 * answer may have committed, and the caller rereads the detail (A8).
 */
export function recordRefund(session: Session, orderId: string, version: number, record: RefundRecordBody)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/refund/record`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, amount: record.amount, refundedOn: record.refundedOn, reference: record.reference, note: record.note }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/cancellation-request` with exactly `{"version": n, "reason": "…", "note": "…"}`
 * (Ticket 43 D2): the detail with the request, or the bounded error (every refusal is `409 STALE_UPDATE`; a bad reason or
 * note is `400`). `note` is the caller's stripped note that `noteProblem` accepted; the server checks it again. Never
 * retried here: a lost answer may have committed.
 */
export function recordCancellationRequest(session: Session, orderId: string, version: number, reason: CancellationReason,
  note: string): Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/cancellation-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, reason, note }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/cancellation-request/notes` with exactly `{"version": n, "note": "…"}` (Ticket 43
 * D19): the detail with the coordination note appended, or the bounded error. `note` is the caller's stripped note. Never
 * retried here.
 */
export function addCoordinationNote(session: Session, orderId: string, version: number, note: string)
  : Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/cancellation-request/notes`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, note }),
  }, (response) => readDetail(response, orderId));
}
