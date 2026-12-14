import { randomBytes } from 'node:crypto';
import { expect, type APIRequestContext, type APIResponse, type Locator, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { errorMessages, type ApiSession } from './apiSession';
import { csrfToken } from './checkoutSupport';
import {
  collectedExpectation, collectedOrder, collectionApi, collectionRows, collectionUi, deliveredAt, expectCollectionAnswer,
  minuteFloor, moneyDifference, moneyOf, moneySum, recordBody, syntheticCollectionNote, syntheticVoidReason, voidBody,
  type CollectedOrder,
} from './codCollectionSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { answeredWhere, countDispatchCommands, settledGoto, type DeliveryActor } from './dispatchSupport';
import { seedReviewProducts, type FixtureOrder, type ReviewProducts } from './manualReviewSupport';
import { detailResponseWhere, expectOrderDetail, orderHistoryRoutes } from './orderHistorySupport';
import { expectTrackedOrder, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import {
  acceptedSnapshot, checkedTrackingNumber, expectInstant, expectStaffDetailResponse, findInQueue, isStaffDetailRequest,
  minorUnits, orderIdSql, orderVersion, queueUi, staffOrdersCopy, statusEvents, storedOrderOf, type PaymentExpectation,
  type QueueHit, type StaffPayment,
} from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { apiUrl, checkedTarget, illustrativeDeliveryFee, psql } from './testApi';

/**
 * Ticket 35 (Submit and review refund obligations without sending money) helpers for the browser and Node tests (e2e
 * plan section 5): the three routes and the Refunds tab query, request bodies (the only place the Q1-Q4 shapes live),
 * API clients for the account, guest and staff sides, the exact-key expectations of the customer `payment` (A6) and
 * the staff `payment` additions (A7), SQL readers of `refund_requests` and the refund events by Tracking Number, the
 * R1 money fingerprint, request matchers and the page objects of the customer refund block and of the staff Refund
 * section, its dialog and the Refunds tab. Tickets 42's `collectedOrder`, `collectionUi` and `expectPayment` are reused
 * (`expectPayment` gains the optional refund check in `staffOrdersSupport.ts`), none copied.
 *
 * Written test-first on 2026-12-13, before the feature: every check follows the implementation plan's contract.
 *
 * Ticket 36 (Record a manually completed Refund with auditable evidence) extends this file, written test-first on
 * 2026-12-14: the record route and the Refunds to send query, the `COMPLETED` and `REFUNDED` states, the A4/A5 key
 * additions (`refunded`, `refundedOn`, the entry's `refund`), the record body, the `refunds` table reader, the record
 * request matchers, the page object of the **Record refund sent** dialog and the copy of implementation plan 8.1-8.3.
 *
 * Privacy: assertion and error messages name the step or the key, never an amount, reason, reference or Tracking Number.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The three routes of implementation plan A1-A3 and the Refunds tab's query (A4). */
export const refundRoutes = {
  submit: (orderId: string) => `/api/user/me/orders/${orderId}/refund-request`,
  guestSubmit: '/api/guest-orders/current/refund-request',
  review: (orderId: string) => `/api/staff/orders/${orderId}/refund/review`,
  /** Ticket 36 (A2): record the Refund an approval led to. */
  record: (orderId: string) => `/api/staff/orders/${orderId}/refund/record`,
  tabQuery: (page = 0) => `?refund=PENDING&page=${page}`,
  /** Ticket 36 (8.3): the Refunds to send tab, approved and not yet recorded, oldest approval first. */
  tabToSendQuery: (page = 0) => `?refund=APPROVED&page=${page}`,
} as const;

export const refundStaffStates = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'COMPLETED'] as const;
export type RefundState = (typeof refundStaffStates)[number];
export const refundCustomerStates = ['REQUESTED', 'APPROVED', 'REJECTED', 'REFUNDED'] as const;
export type CustomerRefundState = (typeof refundCustomerStates)[number];
export const refundSources = ['CUSTOMER', 'COLLECTION_EXCESS'] as const;
export type RefundSource = (typeof refundSources)[number];
export const refundOutcomes = ['APPROVE', 'REJECT'] as const;
export type RefundOutcome = (typeof refundOutcomes)[number];
export const refundEventTypes = ['REFUND_REQUESTED', 'REFUND_APPROVED', 'REFUND_REJECTED', 'REFUND_COMPLETED'] as const;
export type RefundEventType = (typeof refundEventTypes)[number];

/** The English strings of implementation plan section 8 as the specs read them. */
export const refundCopy = {
  // customer (8.1)
  paid: 'Paid (cash on delivery)',
  requestButton: 'Request a refund',
  dialogTitle: 'Request a refund',
  field: 'What went wrong?',
  close: 'Close',
  submit: 'Submit',
  chipRequested: 'Refund requested',
  chipApproved: (amount: string) => `Refund approved · ${taka(amount)}, not sent yet`,
  chipRejected: 'Refund not approved',
  yourReason: (reason: string) => `Your reason: ${reason}`,
  ourReason: (reason: string) => `Our reason: ${reason}`,
  earlierRejection: (reason: string) => `Your earlier request was not approved: ${reason}`,
  // staff (8.2, 8.3)
  tab: staffOrdersCopy.tabs.REFUNDS,
  completed: 'Completed refunds',
  open: 'Open refund',
  refundable: 'Refundable now',
  reviewButton: 'Review refund',
  sourceCustomer: 'Customer request',
  sourceExcess: 'Excess cash',
  chipToReview: 'To review',
  chipApprovedStaff: 'Approved',
  chipRejectedStaff: 'Rejected',
  chipWithdrawn: 'Withdrawn',
  earlierRequests: (count: number) => `Earlier requests (${count})`,
  decision: 'Decision',
  approve: 'Approve',
  reject: 'Reject',
  upTo: (cap: string) => `Up to ${taka(cap)}`,
  rejectOnly: 'No collected cash is left to refund, so this request can only be rejected.',
  atLeast: (floor: string) => `At least ${taka(floor)}, the excess cash`,
  includesExcess: (excess: string) => `Includes ${taka(excess)} excess cash`,
  rejectOpensExcess: (excess: string) => `Rejecting opens a separate request for the ${taka(excess)} excess cash.`,
  approveNote: 'An approval is final and blocks voiding this cash.',
  reasonHintReject: 'The customer will see this reason.',
  reasonHintApprove: 'Staff only.',
  approveLabel: (amount: string) => `Approve ${taka(amount)}`,
  rejectLabel: 'Reject request',
  voidUnavailable: 'Void isn\'t available while a refund is approved against this cash.',
  /** Ticket 36 (8.2): the void line once a refund was recorded against the cash (R > 0). */
  voidUnavailableRefunded: 'Void isn\'t available because a refund was recorded against this cash.',
  ownOrderLine: 'Another staff member must handle refunds on your own order.',
  wentThrough: 'Your decision went through.',
  // Ticket 36 (8.1-8.3): recording the Refund
  tabToSend: staffOrdersCopy.tabs.REFUNDS_TO_SEND,
  tabToSendCaption: staffOrdersCopy.caption.REFUNDS_TO_SEND,
  recordButton: 'Record refund sent',
  recordTitle: 'Record refund sent',
  recordSummary: (amount: string, actor: string, time: string) => `Approved ${taka(amount)} by ${actor} · ${time}`,
  recordAmountLabel: 'Amount',
  recordDateLabel: 'Date the money was handed back',
  recordReferenceLabel: 'Reference',
  recordNoteLabel: 'Note',
  recordReferenceHint: 'Receipt or voucher number, or who handed the cash back. Staff only.',
  recordAtLeast: (floor: string) => `At least ${taka(floor)}, the excess cash`,
  recordFull: (amount: string) => `Record the full ${taka(amount)}`,
  recordRestCloses: (rest: string) => `The remaining ${taka(rest)} of this approval will close. The customer can ask again.`,
  recordFinal: 'A refund record is final. Check the amount, date and reference before saving.',
  recordPrimary: (amount: string) => `Record ${taka(amount)} sent`,
  /**
   * 8.2 / A8: the record dialog's general invalid-input message on a `400` (the dialog stays open, no reload). The plan
   * names the message, not its wording; T3 review settled it to name the date, the usual cause, first.
   */
  recordBadRequest: "This record wasn't saved. Check the date first, then the amount, reference and note, and try again.",
  /** The staff entry's chip once recorded. */
  chipRefundedStaff: 'Refunded',
  /** The evidence line under a completed entry: `Refunded ৳200.00 on 13 Dec 2026 by mod.rahim · Ref: Cash receipt 0142`. */
  evidence: (amount: string, date: string, actor: string, reference: string) =>
    `Refunded ${taka(amount)} on ${date} by ${actor} · Ref: ${reference}`,
  /** The customer chip and the muted line beneath it. */
  chipRefunded: (amount: string) => `Refunded · ${taka(amount)}`,
  sentOn: (date: string) => `Sent on ${date}`,
  refundedRow: 'Refunded',
  refundRecorded: 'Refund recorded.',
  /** A8: the reload rule's notice after a lost answer; distinct from the review's `wentThrough`. */
  refundRecordWentThrough: 'Your refund record went through.',
  requestSent: 'Refund request sent.',
  refundApproved: 'Refund approved.',
  refundRejected: 'Refund request rejected.',
  stale: staffOrdersCopy.stale,
  /** The warn alert a customer sees when the answer carries another request, or the Order changed (`errors.STALE_UPDATE`). */
  customerStale: errorMessages.STALE_UPDATE,
} as const;

/** The longest reason, in UTF-16 units after strip (A1). */
export const refundReasonLimit = 500;

/** Customer `payment` (A6): keys in this order, and the keys of its `refund` (no id, actor or source). */
export const customerPaymentKeyOrder = ['paid', 'refunded', 'canRequestRefund', 'refund'];
export const customerRefundKeyOrder = [
  'state', 'amount', 'reason', 'decisionReason', 'requestedAt', 'earlierRejectionReason', 'refundedOn',
];
/** One staff `refunds[]` entry (A5), in key order; the trailing `refund` is `null` unless `COMPLETED`. */
export const staffRefundEntryKeyOrder = [
  'id', 'source', 'state', 'requestedAmount', 'customerReason', 'requestedAt', 'approvedAmount', 'decisionReason', 'decidedBy',
  'decidedAt', 'refund',
];
/** The staff entry's `refund` object (A5) in key order: the evidence a recorded Refund carries. */
export const refundRecordKeyOrder = ['amount', 'refundedOn', 'reference', 'note', 'recordedBy', 'recordedAt'];
/** Keys that never appear under a customer `payment`, at any depth: ids, actors, sources and evidence of the staff side. */
export const forbiddenCustomerRefundKeys = [
  'id', 'source', 'decidedBy', 'decidedAt', 'requestedAmount', 'approvedAmount', 'customerReason', 'requestedBy',
  'actor', 'username', 'orderVersion', 'reference', 'note', 'recordedBy', 'recordedAt',
];

// ───────────────────────────────────────────── Bodies ─────────────────────────────────────────────

export type SubmitBody = { reason: string };
export type ReviewBody = { version: number; outcome: RefundOutcome; amount?: string; reason: string };
/** The record body (A2): exactly `{version, amount, refundedOn, reference, note}`, `note` `null` when none. */
export type RefundRecordBody = { version: number; amount: string; refundedOn: string; reference: string; note: string | null };

/** The submit body: exactly `{"reason"}` (Q1, Q3: the customer names no amount). The only place that shape lives. */
export function submitBody(fields: { reason: string }): SubmitBody {
  return { reason: fields.reason };
}

/**
 * The review body: `{version, outcome, amount?, reason}` with `amount` for `APPROVE` only (Q3, Q4: the reason is
 * required for both outcomes). The only place that shape lives; a spec that wants a malformed body writes the JSON itself.
 */
export function reviewBody(fields: { version: number; outcome: RefundOutcome; amount?: string; reason: string }): ReviewBody {
  expect(fields.outcome === 'APPROVE' || fields.amount === undefined, 'amount belongs to APPROVE only').toBe(true);
  return {
    version: fields.version, outcome: fields.outcome, ...(fields.amount === undefined ? {} : { amount: fields.amount }),
    reason: fields.reason,
  };
}

/**
 * The record body with all five keys in the order of A2 (`note` `null` unless given). The only place that shape lives; a
 * spec that wants a malformed body writes the JSON itself. Not `codCollectionSupport.recordBody`, the collection's.
 */
export function refundRecordBody(fields: {
  version: number; amount: string; refundedOn: string; reference: string; note?: string | null;
}): RefundRecordBody {
  return {
    version: fields.version, amount: fields.amount, refundedOn: fields.refundedOn, reference: fields.reference,
    note: fields.note ?? null,
  };
}

/** A synthetic evidence reference with a random suffix, so one test's reference never matches another's. */
export function syntheticRefundReference(): string {
  return `Synthetic cash ref ${randomBytes(3).toString('hex')}`;
}

/** The markup variant of the reference (E2E-36-12): rendered literally on the staff detail, never as HTML. */
export function markupRefundReference(): string {
  return `<b>ref</b> & "q" ${randomBytes(3).toString('hex')}`;
}

/** A synthetic recorder's note with a random suffix. */
export function syntheticRefundNote(): string {
  return `Synthetic: handed back in person ${randomBytes(3).toString('hex')}`;
}

/** The longest reference and note, in UTF-16 units after strip (A2). */
export const refundReferenceLimit = 100;
export const refundNoteLimit = 500;

const dhakaOffsetMs = 6 * 60 * 60 * 1000;

/** `instant` (an ISO string, a `Date` or epoch milliseconds) as its Asia/Dhaka date `YYYY-MM-DD` from the fixed +06:00 offset. Pure. */
export function dhakaDateOf(instant: string | number | Date): string {
  const ms = new Date(instant).getTime();
  if (Number.isNaN(ms)) throw new Error('dhakaDateOf needs a valid instant');
  return new Date(ms + dhakaOffsetMs).toISOString().slice(0, 10);
}

/** The message of a Dhaka-midnight crossing (e2e plan section 3): an environment block, not a test failure. */
export const dhakaMidnightCrossed = 'crossed Asia/Dhaka midnight; rerun';

/** The Asia/Dhaka day a test started on, and the check that it still is that day. */
export type DhakaDay = { today: string; assertSameDay: (later?: Date) => void };

/**
 * Refuses a start within five minutes of Asia/Dhaka midnight and reads Dhaka today; `assertSameDay` (called last, in a
 * `finally`, so it replaces any assertion that a stale `today` caused) throws {@link dhakaMidnightCrossed} if the day
 * changed. Pure apart from the clock.
 */
export function dhakaDay(now = new Date()): DhakaDay {
  assertAwayFromDhakaMidnight(now);
  const today = dhakaDateOf(now);
  return {
    today,
    assertSameDay: (later = new Date()) => {
      if (dhakaDateOf(later) !== today) throw new Error(dhakaMidnightCrossed);
    },
  };
}

/** A synthetic customer reason with a random suffix, so one test's reason never matches another's. */
export function syntheticRefundReason(): string {
  return `Synthetic: the item arrived damaged ${randomBytes(3).toString('hex')}`;
}

/** A synthetic staff decision reason with a random suffix. */
export function syntheticDecisionReason(): string {
  return `Synthetic: checked with the customer ${randomBytes(3).toString('hex')}`;
}

/** A log-secret amount: P (or P plus an excess) with at least 3 integer digits (e2e plan section 4); throws below 100.00. */
export function logSecretAmount(amount: string): string {
  if (minorUnits(amount) < 10_000n) {
    throw new Error('A log-secret amount needs at least three integer digits: build the Order with the log fixture');
  }
  return amount;
}

/** The excess the log-capturing cases record on top of P: distinctive and with three integer digits. */
export const logExcess = '4271.35';

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/**
 * The account and staff refund routes over `session`; each returns the raw response. `submit`, `review` and `record` send `body`
 * as JSON exactly as given (a spec builds the body it wants, including a malformed one); `raw` sends any method, path,
 * body and headers (a wrong content type, no Bearer with `token` null); `tab` reads the Refunds tab's page.
 */
export function refundApi(session: ApiSession) {
  const json = { 'Content-Type': 'application/json' };
  const post = (path: string, body: unknown) => session.call('POST', path, { data: JSON.stringify(body), headers: json });
  return {
    submit: (orderId: string, body: unknown) => post(refundRoutes.submit(orderId), body),
    review: (orderId: string, body: unknown) => post(refundRoutes.review(orderId), body),
    /** Ticket 36: the record, sent as JSON exactly as given. */
    record: (orderId: string, body: unknown) => post(refundRoutes.record(orderId), body),
    tab: (page = 0) => session.call('GET', `/api/staff/orders${refundRoutes.tabQuery(page)}`),
    /** Ticket 36: the Refunds to send tab's page. */
    toSend: (page = 0) => session.call('GET', `/api/staff/orders${refundRoutes.tabToSendQuery(page)}`),
    raw: (method: 'GET' | 'POST', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
  };
}
export type RefundApi = ReturnType<typeof refundApi>;

/**
 * The guest submit over `http`, whose cookie jar holds the `MW_GUEST_ORDER` cookie a lookup set (Ticket 30) and whose
 * CSRF token it sends in `X-XSRF-TOKEN`, as `trackingApi`; `csrf: false` leaves the header out.
 */
export function guestRefundApi(http: APIRequestContext) {
  return {
    submit: async (body: unknown, { csrf = true, contentType = 'application/json' } = {}): Promise<APIResponse> =>
      http.fetch(`${apiUrl}${refundRoutes.guestSubmit}`, {
        method: 'POST',
        headers: { 'Content-Type': contentType, ...(csrf ? { 'X-XSRF-TOKEN': await csrfToken(http) } : {}) },
        data: typeof body === 'string' ? body : JSON.stringify(body),
      }),
  };
}

/** Where the Refunds tab lists an Order (`findInQueue` on `REFUNDS`), or `null`. The tab is global: never assume a page. */
export function findRefund(session: ApiSession, trackingNumber: string): Promise<QueueHit | null> {
  return findInQueue(session, trackingNumber, 'REFUNDS');
}

/** Where the Refunds to send tab lists an Order (`findInQueue` on `REFUNDS_TO_SEND`), or `null`. Global: never assume a page. */
export function findRefundToSend(session: ApiSession, trackingNumber: string): Promise<QueueHit | null> {
  return findInQueue(session, trackingNumber, 'REFUNDS_TO_SEND');
}

// ───────────────────────────────────────────── Expectations ─────────────────────────────────────────────

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function expectOrderedKeys(value: unknown, order: string[], what: string): Record<string, unknown> {
  expect(isObject(value), `${what} is a JSON object`).toBe(true);
  expect(Object.keys(value as object), `${what} keys in order`).toEqual(order);
  return value as Record<string, unknown>;
}

function expectMoney(value: unknown, what: string): void {
  expect(typeof value === 'string' && /^[0-9]{1,11}\.[0-9]{2}$/.test(value), `${what} is a money string`).toBe(true);
}

function expectReasonOrNull(value: unknown, what: string): void {
  expect(value === null || (typeof value === 'string' && value.trim() !== '' && value.length <= refundReasonLimit),
    `${what} is null or 1-500 characters`).toBe(true);
}

/** Every key name found at any depth of `value`. */
function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...allKeys(inner)]);
}

export type CustomerRefundExpectation = {
  state: CustomerRefundState;
  /** The approved amount when `APPROVED`, the Refund amount when `REFUNDED`, else `null`. */
  amount?: string | null;
  reason?: string | null;
  decisionReason?: string | null;
  /** Q22(b): the staff reason of the rejection that opened this excess request, else `null` (the default). */
  earlierRejectionReason?: string | null;
  requestedAt?: string;
  /** Ticket 36: the money date, `null` (the default) unless `REFUNDED`. */
  refundedOn?: string | null;
};
export type CustomerPaymentExpectation = {
  paid: string | null; canRequestRefund: boolean; refund?: CustomerRefundExpectation | null;
  /** Ticket 36: the money handed back so far, default `0.00`. */
  refunded?: string;
};
export type CustomerRefund = {
  state: CustomerRefundState; amount: string | null; reason: string | null; decisionReason: string | null;
  requestedAt: string; earlierRejectionReason: string | null; refundedOn: string | null;
};
export type CustomerPayment = { paid: string | null; refunded: string; canRequestRefund: boolean; refund: CustomerRefund | null };

const datePattern = /^\d{4}-\d\d-\d\d$/;

/**
 * Asserts a customer `payment` (A4) and returns it typed: keys `paid, refunded, canRequestRefund, refund` in order;
 * `refund` `null` or exactly `state, amount, reason, decisionReason, requestedAt, earlierRejectionReason, refundedOn` in
 * order; no id, actor, source or evidence key (`reference`, `note`, `recordedBy`, `recordedAt`) at any depth; the A4
 * consistency rules (`refunded` within `paid`, `0.00` without one; `canRequestRefund` only with money still refundable
 * (`paid - refunded > 0`) and no open request, so also after `REFUNDED`; an `APPROVED` or `REFUNDED` state exactly with
 * an `amount`, the approved one within `paid - refunded`, the Refund's within `refunded`; `REFUNDED` exactly with a
 * `refundedOn` date; `decisionReason` exactly for `REJECTED`; `earlierRejectionReason` only with `REQUESTED` and a null
 * `reason`); then `expected` (`refund` default `null`, `earlierRejectionReason`, `refundedOn` default `null`, `refunded`
 * default `0.00`). Pure; messages name the field, never a value.
 */
export function expectCustomerPayment(payment: unknown, expected: CustomerPaymentExpectation): CustomerPayment {
  const view = expectOrderedKeys(payment, customerPaymentKeyOrder, 'customer payment') as unknown as CustomerPayment;
  expect(allKeys(payment).filter((key) => forbiddenCustomerRefundKeys.includes(key)),
    'no staff-side key under the customer payment').toEqual([]);
  if (view.paid !== null) expectMoney(view.paid, 'paid');
  expectMoney(view.refunded, 'refunded');
  expect(view.paid !== null ? minorUnits(view.refunded) <= minorUnits(view.paid) : minorUnits(view.refunded) === 0n,
    'refunded is within paid, and zero without it').toBe(true);
  expect(typeof view.canRequestRefund, 'canRequestRefund is a boolean').toBe('boolean');
  const returnable = view.paid === null ? 0n : minorUnits(view.paid) - minorUnits(view.refunded);
  if (view.refund !== null) {
    const refund = expectOrderedKeys(view.refund, customerRefundKeyOrder, 'customer refund') as unknown as CustomerRefund;
    expect(refundCustomerStates.includes(refund.state), 'the refund state is known').toBe(true);
    expectInstant(refund.requestedAt, 'refund requestedAt');
    expectReasonOrNull(refund.reason, 'reason');
    expectReasonOrNull(refund.decisionReason, 'decisionReason');
    expectReasonOrNull(refund.earlierRejectionReason, 'earlierRejectionReason');
    expect(refund.state === 'APPROVED' || refund.state === 'REFUNDED', 'APPROVED or REFUNDED exactly with an amount')
      .toBe(refund.amount !== null);
    if (refund.amount !== null) {
      expectMoney(refund.amount, 'refund amount');
      expect(refund.state === 'REFUNDED' ? minorUnits(refund.amount) <= minorUnits(view.refunded)
        : view.paid !== null && minorUnits(refund.amount) <= returnable, 'an amount is within the money it draws on')
        .toBe(true);
    }
    expect(refund.state === 'REFUNDED', 'refundedOn exactly for REFUNDED').toBe(refund.refundedOn !== null);
    if (refund.refundedOn !== null) {
      expect(datePattern.test(refund.refundedOn), 'refundedOn is a date').toBe(true);
      expect(minorUnits(view.refunded) > 0n, 'a REFUNDED request means money was refunded').toBe(true);
    }
    expect(refund.state === 'REJECTED', 'decisionReason exactly for REJECTED').toBe(refund.decisionReason !== null);
    if (refund.earlierRejectionReason !== null) {
      expect(refund.state === 'REQUESTED' && refund.reason === null,
        'an earlier rejection rides only on a REQUESTED excess request').toBe(true);
    }
  }
  if (view.canRequestRefund) {
    expect(returnable > 0n && (view.refund === null || view.refund.state === 'REJECTED' || view.refund.state === 'REFUNDED'),
      'the button is offered only with money still refundable and no open request').toBe(true);
  }
  expect(view.paid === expected.paid, 'the expected paid amount').toBe(true);
  expect(view.refunded === (expected.refunded ?? '0.00'), 'the expected refunded amount').toBe(true);
  expect(view.canRequestRefund, 'the expected canRequestRefund').toBe(expected.canRequestRefund);
  const want = expected.refund ?? null;
  if (want === null) {
    expect(view.refund === null, 'no refund is expected').toBe(true);
  } else {
    expect(view.refund !== null, 'a refund is expected').toBe(true);
    const refund = view.refund!;
    expect(refund.state, 'the expected refund state').toBe(want.state);
    expect(refund.amount === (want.amount ?? null), 'the expected refund amount').toBe(true);
    if (want.reason !== undefined) expect(refund.reason === want.reason, 'the expected reason').toBe(true);
    expect(refund.decisionReason === (want.decisionReason ?? null), 'the expected decisionReason').toBe(true);
    expect(refund.earlierRejectionReason === (want.earlierRejectionReason ?? null), 'the expected earlierRejectionReason')
      .toBe(true);
    expect(refund.refundedOn === (want.refundedOn ?? null), 'the expected refundedOn').toBe(true);
    if (want.requestedAt !== undefined) {
      expect(Date.parse(refund.requestedAt) === Date.parse(want.requestedAt), 'the expected requestedAt').toBe(true);
    }
  }
  return view;
}

/** `expectOrderDetail` (whose keys include `payment`) for an account detail; `payment` (A6) is checked by `expectCustomerPayment`. */
export function expectCustomerDetail(body: unknown, stored: ReturnType<typeof storedOrderOf>,
  options: { id: string; placedAt: string }, payment: CustomerPaymentExpectation): CustomerPayment {
  expect(isObject(body), 'the detail is a JSON object').toBe(true);
  expectOrderDetail(body, stored, options);
  return expectCustomerPayment((body as Record<string, unknown>).payment, payment);
}

/** `expectTrackedOrder` for a guest `current` body whose `payment` is checked by `expectCustomerPayment`. */
export function expectTrackedDetail(body: unknown, stored: ReturnType<typeof storedOrderOf>,
  options: { placedAt: string }, payment: CustomerPaymentExpectation): CustomerPayment {
  expect(isObject(body), 'the tracked Order is a JSON object').toBe(true);
  expectTrackedOrder(body, stored, options);
  return expectCustomerPayment((body as Record<string, unknown>).payment, payment);
}

/** A `200` customer answer: `no-store`, a correlated `X-Request-ID` and no cookie; returns the parsed body. */
export async function expectCustomerJson(response: APIResponse | Response, status = 200): Promise<unknown> {
  expect(response.status(), 'customer refund answer status').toBe(status);
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  return JSON.parse(await response.text()) as unknown;
}

/** A `200` account submit answer: the account detail with `payment` as `expected`. */
export async function expectAccountRefundAnswer(response: APIResponse | Response, order: FixtureOrder,
  expected: CustomerPaymentExpectation): Promise<CustomerPayment> {
  return expectCustomerDetail(await expectCustomerJson(response), storedOrderOf(order.trackingNumber),
    { id: order.orderId, placedAt: order.placedAt }, expected);
}

/** A `200` guest submit (or `current`) answer: the tracked Order with `payment` as `expected`. */
export async function expectGuestRefundAnswer(response: APIResponse | Response, order: FixtureOrder,
  expected: CustomerPaymentExpectation): Promise<CustomerPayment> {
  return expectTrackedDetail(await expectCustomerJson(response), storedOrderOf(order.trackingNumber),
    { placedAt: order.placedAt }, expected);
}

/** The evidence a recorded Refund carries (A5): `recordedBy` is a username, `null` once the recorder is deleted. */
export type StaffRefundRecord = {
  amount: string; refundedOn: string; reference: string; note: string | null; recordedBy: string | null; recordedAt: string;
};
export type StaffRefundEntry = {
  id: string; source: RefundSource; state: RefundState; requestedAmount: string; customerReason: string | null;
  requestedAt: string; approvedAmount: string | null; decisionReason: string | null; decidedBy: string | null;
  decidedAt: string | null; refund: StaffRefundRecord | null;
};
/** What a spec expects of a `COMPLETED` entry's `refund`; a field left out is only checked for shape. */
export type RefundRecordExpectation = {
  amount: string; refundedOn?: string; reference?: string; note?: string | null; recordedBy?: string | null;
};
export type RefundEntryExpectation = {
  source: RefundSource; state: RefundState; requestedAmount?: string; customerReason?: string | null;
  approvedAmount?: string | null; decisionReason?: string | null;
  /** The deciding staff username (`null` for a pending entry or a removed user). */
  decidedBy?: string | null;
  /** Ticket 36: the evidence of a `COMPLETED` entry; the entry's `refund` is `null` when this is left out. */
  refund?: RefundRecordExpectation | null;
};
export type StaffRefundExpectation = {
  /** Default: the sum of the expected `COMPLETED` entries' `refund.amount`, else `0.00`. */
  refunded?: string;
  /** Default `0.00`; a spec with an open request passes it (5.2: pending `min(requested, max(0, C - R))`, approved the amount). */
  openRefund?: string;
  /** Default: the 5.2 value for the given `openRefund` (`max(0, C - R - O)`). */
  refundable?: string;
  /**
   * Default: `"0.01"` while an entry is `PENDING_REVIEW`; while one is `APPROVED` the A5 formula
   * `max(0.01, min(max(0, excess - refunded), approvedAmount))` for any source; else `null`.
   */
  minApproval?: string | null;
  /** Default `false`. */
  ownOrder?: boolean;
  /** Default `[]`. Oldest first. */
  refunds?: RefundEntryExpectation[];
};

const isoDay = /^\d{4}-\d\d-\d\d$/;

/** A5's approval floor in minor units: `max(0.01, min(max(0, excess - refunded), approved))`. Pure. */
export function approvalFloorUnits(excess: bigint, refunded: bigint, approved: bigint): bigint {
  const unreturned = excess > refunded ? excess - refunded : 0n;
  const floor = unreturned < approved ? unreturned : approved;
  return floor > 1n ? floor : 1n;
}

/**
 * Asserts the refund part of a staff `payment` (A5) and returns the entries: the keys `refunded, openRefund, refundable,
 * minApproval, ownOrder, refunds` (checked in order by `expectPayment` once `refund` is passed); money strings; entries
 * with exact keys in order (the trailing `refund` is `null` unless `COMPLETED`, else exactly `amount, refundedOn,
 * reference, note, recordedBy, recordedAt`), a `Z` instant for `requestedAt`, `requestedAt` not decreasing; the entry
 * fields agree with `state` (the CHECK of section 6: `APPROVED` and `COMPLETED` carry the approval columns); `refunded`
 * is the sum of the `refund.amount`s and within `collected`, each Refund within its approval and dated no later than the
 * Dhaka date of its `recordedAt`; at most one open (`PENDING_REVIEW` or `APPROVED`) entry; `openRefund` and `refundable`
 * equal the 5.2 values from `collected`, `refunded` and the open entry; `minApproval` `null` exactly without an open
 * entry, else `"0.01"` or (a `CUSTOMER` request) the unreturned excess while pending, and the A5 floor while approved,
 * any source; `ownOrder` a boolean. Then `expected`, which is never derived from the body except an approved amount the
 * expectation leaves out. Pure.
 */
export function expectStaffRefunds(payment: StaffPayment, expected: StaffRefundExpectation = {}): StaffRefundEntry[] {
  const refunded = payment.refunded;
  expectMoney(refunded, 'refunded');
  expectMoney(payment.openRefund, 'openRefund');
  expectMoney(payment.refundable, 'refundable');
  expect(typeof payment.ownOrder, 'ownOrder is a boolean').toBe('boolean');
  expect(Array.isArray(payment.refunds), 'refunds is an array').toBe(true);
  const entries = payment.refunds as StaffRefundEntry[];
  let completedUnits = 0n;
  for (const [index, entry] of entries.entries()) {
    expectOrderedKeys(entry, staffRefundEntryKeyOrder, `refund ${index}`);
    expect(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(entry.id), `refund ${index} id is a UUID`).toBe(true);
    expect(refundSources.includes(entry.source), `refund ${index} source`).toBe(true);
    expect(refundStaffStates.includes(entry.state), `refund ${index} state`).toBe(true);
    expectMoney(entry.requestedAmount, `refund ${index} requestedAmount`);
    expect(minorUnits(entry.requestedAmount) > 0n, `refund ${index} requestedAmount is positive`).toBe(true);
    expect((entry.source === 'CUSTOMER') === (entry.customerReason !== null), `refund ${index} customerReason only for CUSTOMER`)
      .toBe(true);
    expectReasonOrNull(entry.customerReason, `refund ${index} customerReason`);
    expectInstant(entry.requestedAt, `refund ${index} requestedAt`);
    const approvedOrDone = entry.state === 'APPROVED' || entry.state === 'COMPLETED';
    expect(approvedOrDone, `refund ${index} approvedAmount exactly when APPROVED or COMPLETED`).toBe(entry.approvedAmount !== null);
    if (entry.approvedAmount !== null) {
      expectMoney(entry.approvedAmount, `refund ${index} approvedAmount`);
      expect(minorUnits(entry.approvedAmount) > 0n, `refund ${index} approvedAmount is positive`).toBe(true);
    }
    expect(approvedOrDone || entry.state === 'REJECTED', `refund ${index} decisionReason exactly when decided with one`)
      .toBe(entry.decisionReason !== null);
    expectReasonOrNull(entry.decisionReason, `refund ${index} decisionReason`);
    expect(entry.state === 'PENDING_REVIEW', `refund ${index} decidedAt exactly when decided`).toBe(entry.decidedAt === null);
    if (entry.decidedAt !== null) expectInstant(entry.decidedAt, `refund ${index} decidedAt`);
    if (entry.decidedAt === null) expect(entry.decidedBy, `refund ${index} has no decider while pending`).toBeNull();
    expect(entry.decidedBy === null || (typeof entry.decidedBy === 'string' && entry.decidedBy.length > 0),
      `refund ${index} decidedBy`).toBe(true);
    if (entry.state === 'WITHDRAWN') expect(entry.source, `refund ${index} only an excess request is withdrawn`).toBe('COLLECTION_EXCESS');
    expect(entry.state === 'COMPLETED', `refund ${index} evidence exactly when COMPLETED`).toBe(entry.refund !== null);
    if (entry.refund !== null) {
      const record = expectOrderedKeys(entry.refund, refundRecordKeyOrder, `refund ${index} evidence`) as unknown as StaffRefundRecord;
      expectMoney(record.amount, `refund ${index} Refund amount`);
      expect(minorUnits(record.amount) > 0n && minorUnits(record.amount) <= minorUnits(entry.approvedAmount!),
        `refund ${index} Refund is positive and within its approval`).toBe(true);
      expect(typeof record.refundedOn === 'string' && isoDay.test(record.refundedOn), `refund ${index} refundedOn is a date`).toBe(true);
      expectInstant(record.recordedAt, `refund ${index} recordedAt`);
      expect(record.refundedOn <= dhakaDateOf(record.recordedAt), `refund ${index} refundedOn is not after the day it was recorded`)
        .toBe(true);
      expect(typeof record.reference === 'string' && record.reference.trim() !== '' && record.reference.length <= refundReferenceLimit
        && !/[\r\n]/.test(record.reference), `refund ${index} reference is one line of 1-100 characters`).toBe(true);
      expect(record.note === null || (typeof record.note === 'string' && record.note.trim() !== ''
        && record.note.length <= refundNoteLimit), `refund ${index} note is null or 1-500 characters`).toBe(true);
      expect(record.recordedBy === null || (typeof record.recordedBy === 'string' && record.recordedBy.length > 0),
        `refund ${index} recordedBy`).toBe(true);
      completedUnits += minorUnits(record.amount);
    }
    if (index > 0) {
      expect(Date.parse(entry.requestedAt) >= Date.parse(entries[index - 1].requestedAt),
        `refund ${index} follows refund ${index - 1}`).toBe(true);
    }
  }
  const collected = minorUnits(payment.collected);
  expect(minorUnits(refunded!) === completedUnits, 'refunded is the sum of the recorded Refunds').toBe(true);
  expect(completedUnits <= collected, 'refunded is within collected').toBe(true);
  const open = entries.filter((entry) => entry.state === 'PENDING_REVIEW' || entry.state === 'APPROVED');
  expect(open.length <= 1, 'at most one open refund').toBe(true);
  const completed = minorUnits(refunded!);
  const cap = collected > completed ? collected - completed : 0n;
  let openUnits = 0n;
  if (open.length === 1) {
    const [entry] = open;
    openUnits = entry.state === 'APPROVED' ? minorUnits(entry.approvedAmount!)
      : (minorUnits(entry.requestedAmount) < cap ? minorUnits(entry.requestedAmount) : cap);
  }
  expect(minorUnits(payment.openRefund!) === openUnits, 'openRefund follows the open request (5.2)').toBe(true);
  const free = cap - openUnits;
  expect(minorUnits(payment.refundable!) === (free > 0n ? free : 0n), 'refundable is max(0, C - R - O)').toBe(true);
  expect(payment.minApproval === null, 'minApproval is null exactly without an open request').toBe(open.length === 0);
  if (payment.minApproval !== null && payment.minApproval !== undefined) {
    expectMoney(payment.minApproval, 'minApproval');
    const floor = minorUnits(payment.minApproval);
    const [entry] = open;
    const excess = minorUnits(payment.excess);
    if (entry.state === 'APPROVED') {
      expect(floor === approvalFloorUnits(excess, completed, minorUnits(entry.approvedAmount!)),
        'minApproval of an approval is max(0.01, min(unreturned excess, approved))').toBe(true);
    } else {
      expect(floor >= 1n && floor <= (cap > 1n ? cap : 1n), 'minApproval is between 0.01 and the cap').toBe(true);
      const unreturned = excess > completed ? excess - completed : 0n;
      expect(payment.minApproval === '0.01' || (entry.source === 'CUSTOMER' && floor === unreturned),
        'minApproval is 0.01 unless a customer request sits on an unreturned excess').toBe(true);
    }
  }

  const wantEntries = expected.refunds ?? [];
  const wantRefunded = expected.refunded ?? moneyOf(wantEntries.reduce(
    (sum, entry) => sum + (entry.refund ? minorUnits(entry.refund.amount) : 0n), 0n));
  expect(refunded === wantRefunded, 'the expected refunded amount').toBe(true);
  expect(payment.openRefund === (expected.openRefund ?? '0.00'), 'the expected openRefund').toBe(true);
  if (expected.refundable !== undefined) expect(payment.refundable === expected.refundable, 'the expected refundable').toBe(true);
  let wantFloor: string | null;
  if (expected.minApproval !== undefined) {
    wantFloor = expected.minApproval;
  } else if (wantEntries.some((entry) => entry.state === 'PENDING_REVIEW')) {
    wantFloor = '0.01';
  } else {
    const approvedIndex = wantEntries.findIndex((entry) => entry.state === 'APPROVED');
    if (approvedIndex < 0) {
      wantFloor = null;
    } else {
      const approvedAmount = wantEntries[approvedIndex].approvedAmount ?? entries[approvedIndex]?.approvedAmount;
      wantFloor = approvedAmount === null || approvedAmount === undefined ? null
        : moneyOf(approvalFloorUnits(minorUnits(payment.excess), minorUnits(wantRefunded), minorUnits(approvedAmount)));
    }
  }
  expect(payment.minApproval === wantFloor, 'the expected minApproval').toBe(true);
  expect(payment.ownOrder, 'the expected ownOrder').toBe(expected.ownOrder ?? false);
  expect(entries.length, 'the expected number of refund entries').toBe(wantEntries.length);
  for (const [index, want] of wantEntries.entries()) {
    const entry = entries[index];
    expect(entry.source, `refund ${index} expected source`).toBe(want.source);
    expect(entry.state, `refund ${index} expected state`).toBe(want.state);
    if (want.requestedAmount !== undefined) expect(entry.requestedAmount === want.requestedAmount, `refund ${index} expected requestedAmount`).toBe(true);
    if (want.customerReason !== undefined) expect(entry.customerReason === want.customerReason, `refund ${index} expected customerReason`).toBe(true);
    if (want.approvedAmount !== undefined) expect(entry.approvedAmount === want.approvedAmount, `refund ${index} expected approvedAmount`).toBe(true);
    if (want.decisionReason !== undefined) expect(entry.decisionReason === want.decisionReason, `refund ${index} expected decisionReason`).toBe(true);
    if (want.decidedBy !== undefined) expect(entry.decidedBy === want.decidedBy, `refund ${index} expected decidedBy`).toBe(true);
    if (want.refund === undefined || want.refund === null) {
      expect(entry.refund === null, `refund ${index} expected no evidence`).toBe(true);
    } else {
      expect(entry.refund !== null, `refund ${index} expected evidence`).toBe(true);
      const record = entry.refund!;
      expect(record.amount === want.refund.amount, `refund ${index} expected Refund amount`).toBe(true);
      if (want.refund.refundedOn !== undefined) expect(record.refundedOn === want.refund.refundedOn, `refund ${index} expected refundedOn`).toBe(true);
      if (want.refund.reference !== undefined) expect(record.reference === want.refund.reference, `refund ${index} expected reference`).toBe(true);
      if (want.refund.note !== undefined) expect(record.note === want.refund.note, `refund ${index} expected note`).toBe(true);
      if (want.refund.recordedBy !== undefined) expect(record.recordedBy === want.refund.recordedBy, `refund ${index} expected recordedBy`).toBe(true);
    }
  }
  return entries;
}

/** `PaymentExpectation.refund` for `expected`: the check `expectPayment` runs on the staff `payment`. */
export function refundCheck(expected: StaffRefundExpectation = {}): NonNullable<PaymentExpectation['refund']> {
  return (payment) => { expectStaffRefunds(payment, expected); };
}

/**
 * The refund expectation of a staff `payment` right after the Order's collection of `amount` against `payable` and no
 * customer request: nothing refunded; an excess opens one pending `COLLECTION_EXCESS` request for it (Q11, 5.2), so the
 * open obligation is the excess and the rest, `payable`, stays refundable.
 */
export function afterRecord(payable: string, amount: string): StaffRefundExpectation {
  const over = minorUnits(amount) - minorUnits(payable);
  if (over <= 0n) return { refundable: amount, minApproval: null, refunds: [] };
  const excess = moneyOf(over);
  return {
    openRefund: excess, refundable: payable, minApproval: '0.01',
    refunds: [{ source: 'COLLECTION_EXCESS', state: 'PENDING_REVIEW', requestedAmount: excess, customerReason: null }],
  };
}

/**
 * `collectedOrder` that also checks the refund keys of the record's answer (the default of `afterRecord`), so every
 * Ticket 35 fixture asserts the widened `payment`. A record made while a customer request is pending passes its own
 * `refund` through `collectedOrder`'s option instead.
 */
export async function refundableOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: { amount?: string; note?: string | null; approve?: boolean } = {}): Promise<CollectedOrder> {
  const payable = storedOrderOf(order.trackingNumber).originalTotal;
  const amount = options.amount ?? payable;
  return collectedOrder(staff, order, assignee, { ...options, refund: refundCheck(afterRecord(payable, amount)) });
}

/** The expectation of a staff `payment` for a collected, uncollected-by-request Order, for the page-object detail checks. */
export function collectedPaymentExpectation(payable: string, amount: string, actor?: string): PaymentExpectation {
  const over = minorUnits(amount) - minorUnits(payable);
  return {
    state: 'COLLECTED', collected: amount, excess: over > 0n ? moneyOf(over) : '0.00', entries: 1, voided: 0,
    active: { amount, actor }, refund: refundCheck(afterRecord(payable, amount)),
  };
}

/** The staff `payment` of an Order nothing was collected for and nobody asked a refund of (Ticket 42's default plus the keys). */
export const uncollectedPaymentExpectation: PaymentExpectation = { refund: refundCheck({ refundable: '0.00' }) };

/** A pending `CUSTOMER` request for `amount` (the whole collected cash, Q3) with the customer's `reason`. */
export function pendingCustomer(amount: string, reason: string): RefundEntryExpectation {
  return {
    source: 'CUSTOMER', state: 'PENDING_REVIEW', requestedAmount: amount, customerReason: reason, approvedAmount: null,
    decisionReason: null, decidedBy: null,
  };
}

/** A pending `COLLECTION_EXCESS` request for `amount`: no customer reason, no decision. */
export function pendingExcess(amount: string): RefundEntryExpectation {
  return {
    source: 'COLLECTION_EXCESS', state: 'PENDING_REVIEW', requestedAmount: amount, customerReason: null, approvedAmount: null,
    decisionReason: null, decidedBy: null,
  };
}

export { moneyDifference, moneySum };

// ───────────────────────────────────────────── SQL readers ─────────────────────────────────────────────

/** `column` as a UTC ISO instant with microseconds and `Z`, as SQL text. */
function instantSql(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export type RefundRow = {
  id: string; state: RefundState; source: RefundSource; requestedAmount: string; approvedAmount: string | null;
  customerReasonLength: number | null; decisionReasonLength: number | null; decidedBy: string | null; requestedAt: string;
  orderVersion: number; decidedOrderVersion: number | null;
};

/**
 * Every `refund_requests` row of the Order with `trackingNumber`, oldest (by `order_version`) first: id, state, source,
 * the requested and approved amounts (text), the reason lengths (never the text, so a failure never prints one), the
 * decider's username, `requested_at` as a UTC instant and the Order versions the request and its decision were made at.
 */
export function refundRows(trackingNumber: string): RefundRow[] {
  const schema = checkedTarget('refundRows');
  const order = orderIdSql(schema, checkedTrackingNumber('refundRows', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('id', r.id, 'state', r.state, 'source', r.source,`
    + ` 'requestedAmount', r.requested_amount::text, 'approvedAmount', r.approved_amount::text,`
    + ` 'customerReasonLength', char_length(r.customer_reason), 'decisionReasonLength', char_length(r.decision_reason),`
    + ` 'decidedBy', d.username, 'requestedAt', ${instantSql('r.requested_at')}, 'orderVersion', r.order_version,`
    + ` 'decidedOrderVersion', r.decided_order_version) ORDER BY r.order_version, r.requested_at), '[]'::json)`
    + ` FROM ${schema}.refund_requests r LEFT JOIN ${schema}.users d ON d.id = r.decided_by_user_id`
    + ` WHERE r.order_id = ${order};`);
  if (!rows) throw new Error('refundRows returned no database projection');
  return JSON.parse(rows) as RefundRow[];
}

/** The number of `refund_requests` rows in this run's schema (a spec compares it before and after a refused step). */
export function refundRowTotal(): number {
  const schema = checkedTarget('refundRowTotal');
  return Number(psql(`SELECT count(*) FROM ${schema}.refund_requests;`));
}

export type RefundEvent = { type: RefundEventType; refundRequestId: string };

/** The refund outbox rows of the Order with `trackingNumber`: event type and the request each links to, sorted. */
export function outboxRefundEvents(trackingNumber: string): RefundEvent[] {
  const schema = checkedTarget('outboxRefundEvents');
  const order = orderIdSql(schema, checkedTrackingNumber('outboxRefundEvents', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('type', e.event_type,`
    + ` 'refundRequestId', e.refund_request_id) ORDER BY e.event_type, e.refund_request_id), '[]'::json)`
    + ` FROM ${schema}.outbox_events e WHERE e.order_id = ${order} AND e.refund_request_id IS NOT NULL;`);
  if (!rows) throw new Error('outboxRefundEvents returned no database projection');
  return JSON.parse(rows) as RefundEvent[];
}

export type RecordedRow = {
  id: string; refundRequestId: string; amount: string; refundedOn: string; referenceLength: number; noteLength: number | null;
  recordedBy: string | null; recordedAt: string; orderVersion: number; hasRequestId: boolean;
};

/**
 * Every `refunds` row of the Order with `trackingNumber` (Ticket 36's insert-only table), oldest first: id, the request it
 * completes, the amount (text), `refunded_on` as `YYYY-MM-DD`, the reference and note lengths (never the text, so a
 * failure never prints one; `recordedEvidence` reads the text for a boolean comparison), the recorder's username,
 * `recorded_at` as a UTC instant, the Order version it was recorded at and whether a request id is stored. Not
 * `refundRows`, which reads the requests.
 */
export function recordedRows(trackingNumber: string): RecordedRow[] {
  const schema = checkedTarget('recordedRows');
  const order = orderIdSql(schema, checkedTrackingNumber('recordedRows', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('id', f.id, 'refundRequestId', f.refund_request_id,`
    + ` 'amount', f.amount::text, 'refundedOn', to_char(f.refunded_on, 'YYYY-MM-DD'),`
    + ` 'referenceLength', char_length(f.reference), 'noteLength', char_length(f.note), 'recordedBy', u.username,`
    + ` 'recordedAt', ${instantSql('f.recorded_at')}, 'orderVersion', f.order_version,`
    + ` 'hasRequestId', f.request_id IS NOT NULL) ORDER BY f.order_version, f.recorded_at), '[]'::json)`
    + ` FROM ${schema}.refunds f LEFT JOIN ${schema}.users u ON u.id = f.recorded_by_user_id`
    + ` WHERE f.order_id = ${order};`);
  if (!rows) throw new Error('recordedRows returned no database projection');
  return JSON.parse(rows) as RecordedRow[];
}

/**
 * The stored reference and note of the Order's Refunds, oldest first, for a comparison that reports a boolean (`expect(
 * stored.reference === typed, step)`); never pass the result to a matcher that prints its operands.
 */
export function recordedEvidence(trackingNumber: string): { reference: string; note: string | null }[] {
  const schema = checkedTarget('recordedEvidence');
  const order = orderIdSql(schema, checkedTrackingNumber('recordedEvidence', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('reference', f.reference, 'note', f.note)`
    + ` ORDER BY f.order_version, f.recorded_at), '[]'::json) FROM ${schema}.refunds f WHERE f.order_id = ${order};`);
  if (!rows) throw new Error('recordedEvidence returned no database projection');
  return JSON.parse(rows) as { reference: string; note: string | null }[];
}

/** The number of `refunds` rows in this run's schema (a spec compares it before and after a refused step). */
export function recordedTotal(): number {
  const schema = checkedTarget('recordedTotal');
  return Number(psql(`SELECT count(*) FROM ${schema}.refunds;`));
}

/**
 * Moves the Order's active collection `days` back (`collected_at` and `recorded_at`, which keeps `ck_cod_collections_time`)
 * so a Refund can be dated yesterday or earlier: the date bound is the Asia/Dhaka date of `collected_at`. Unlike the
 * backend helper it leaves the Delivered status change alone, because the staff detail's history check needs every
 * transition after the placement. Returns the collection's new Asia/Dhaka date. Throws unless exactly one row moved.
 */
export function moveCollectionBack(trackingNumber: string, days: number): string {
  expect(Number.isInteger(days) && days > 0 && days < 400, 'the move is a whole number of days').toBe(true);
  const schema = checkedTarget('moveCollectionBack');
  const order = orderIdSql(schema, checkedTrackingNumber('moveCollectionBack', trackingNumber));
  const moved = psql(`WITH moved AS (UPDATE ${schema}.cod_collections SET collected_at = collected_at - make_interval(days => ${days}),`
    + ` recorded_at = recorded_at - make_interval(days => ${days}) WHERE order_id = ${order} AND voided_at IS NULL RETURNING 1)`
    + ` SELECT count(*) FROM moved;`);
  if (moved !== '1') throw new Error('moveCollectionBack moved no single active collection');
  return collectionDhakaDate(trackingNumber);
}

/** The Asia/Dhaka date of the Order's active collection (the lower bound of a Refund's `refundedOn`). */
export function collectionDhakaDate(trackingNumber: string): string {
  const active = collectionRows(trackingNumber).filter((row) => !row.voided);
  expect(active.length, 'one active collection').toBe(1);
  return dhakaDateOf(active[0].collectedAt);
}

/** The refund event types of `outboxRefundEvents`, counted (`{}` when none). */
export function refundEventCounts(trackingNumber: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of outboxRefundEvents(trackingNumber)) counts[event.type] = (counts[event.type] ?? 0) + 1;
  return counts;
}

/**
 * The R1 fingerprint of the Order with `trackingNumber` (e2e plan section 4): its collection rows, status, status
 * events and accepted snapshot. Ticket 37's `moneyFingerprint` counts refund tables too, so it moves by design; this
 * one does not, and is identical before a submit, after it and after a review.
 */
export function collectedMoney(trackingNumber: string): unknown {
  return {
    collections: collectionRows(trackingNumber),
    status: storedOrderOf(trackingNumber).status,
    statusEvents: statusEvents(trackingNumber),
    snapshot: acceptedSnapshot([trackingNumber]),
  };
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const accountSubmitPath = /^\/api\/user\/me\/orders\/[^/]+\/refund-request$/;
const reviewPath = /^\/api\/staff\/orders\/[^/]+\/refund\/review$/;
const recordPath = /^\/api\/staff\/orders\/[^/]+\/refund\/record$/;

/** The account or guest submit (`POST .../refund-request`) on the API origin. */
export const isRefundSubmitRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && (accountSubmitPath.test(url.pathname) || url.pathname === refundRoutes.guestSubmit);
/** `POST /api/staff/orders/{orderId}/refund/review` on the API origin. */
export const isRefundReviewRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && reviewPath.test(url.pathname);

/** `POST /api/staff/orders/{orderId}/refund/record` on the API origin (Ticket 36). */
export const isRefundRecordRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && recordPath.test(url.pathname);

/** The next answered (not `401`) submit response of the page; start it before the action. */
export function submitResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRefundSubmitRequest);
}
/** The next answered (not `401`) review response of the page; start it before the action. */
export function reviewResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRefundReviewRequest);
}

/** The next answered (not `401`) record response of the page; start it before the action. */
export function recordResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRefundRecordRequest);
}

/** Counts the page's refund commands by kind (`submit`, `review`, `record`) and the dispatch commands Ticket 40 and 41 count. */
export function countRefundCommands(page: Page) {
  return countDispatchCommands(page, [
    ['submit', isRefundSubmitRequest], ['review', isRefundReviewRequest], ['record', isRefundRecordRequest],
  ]);
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `text` as a pattern that takes a typographic apostrophe for a straight one; anchored when `whole`. */
function textPattern(text: string, whole = false): RegExp {
  const body = escapeRegExp(text).replace(/'/g, '[\'’]');
  return new RegExp(whole ? `^\\s*${body}\\s*$` : body);
}

/**
 * The customer's refund parts of the account Order details and of the guest tracking view (implementation plan 8.1):
 * the "Paid (cash on delivery)" totals row, the state chip with its reason lines, **Request a refund** and its dialog.
 * `submit` types the reason, presses **Submit** and returns the answer (not checked, so a refusal can be asserted).
 */
export function refundRequestUi(page: Page) {
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog').filter({ has: page.getByLabel(refundCopy.field, { exact: true }) });
  const chip = (text: string) => main.locator('.chip').filter({ hasText: textPattern(text, true) });
  const ui = {
    main,
    /** The Order's totals, where the Paid row sits under Total. */
    totals: main.locator('.totals'),
    paidRow: (amount: string) => new RegExp(`${escapeRegExp(refundCopy.paid)}\\s*${escapeRegExp(taka(amount))}`),
    expectPaid: (amount: string) => expect(main.locator('.totals')).toContainText(ui.paidRow(amount)),
    expectNoPaid: () => expect(main).not.toContainText(refundCopy.paid),
    chipRequested: chip(refundCopy.chipRequested),
    chipApproved: (amount: string) => chip(refundCopy.chipApproved(amount)),
    chipRejected: chip(refundCopy.chipRejected),
    /** Any refund chip, whatever the state. */
    anyChip: main.locator('.chip').filter({ hasText: /^\s*(Refund (requested|approved|not approved)|Refunded ·)/ }),
    /** Ticket 36 (8.1): the success chip, "Refunded · ৳X". */
    chipRefunded: (amount: string) => chip(refundCopy.chipRefunded(amount)),
    /** The muted line under the chip, "Sent on 13 Dec 2026". */
    sentOn: (date: string) => main.getByText(refundCopy.sentOn(date), { exact: true }),
    anySentOn: main.getByText(/^Sent on /),
    /** The totals row "Refunded ৳X" (only when refunded > 0); never the chip, whose text has " · " between. */
    refundedRow: (amount: string) => new RegExp(`${escapeRegExp(refundCopy.refundedRow)}\\s*${escapeRegExp(taka(amount))}`),
    expectRefundedRow: (amount: string) => expect(main.locator('.totals')).toContainText(ui.refundedRow(amount)),
    expectNoRefundedRow: () => expect(main.locator('.totals')).not.toContainText(new RegExp(`${escapeRegExp(refundCopy.refundedRow)}\\s*৳`)),
    yourReason: (reason: string) => main.getByText(refundCopy.yourReason(reason)),
    ourReason: (reason: string) => main.getByText(refundCopy.ourReason(reason)),
    earlierLine: (reason: string) => main.getByText(refundCopy.earlierRejection(reason)),
    anyYourReason: main.getByText(/^Your reason:/),
    anyEarlierLine: main.getByText(/^Your earlier request was not approved:/),
    requestButton: main.getByRole('button', { name: refundCopy.requestButton, exact: true }),
    dialog,
    heading: dialog.getByRole('heading', { name: refundCopy.dialogTitle, exact: true }),
    field: dialog.getByLabel(refundCopy.field, { exact: true }),
    close: dialog.getByRole('button', { name: refundCopy.close, exact: true }),
    submitButton: dialog.getByRole('button', { name: refundCopy.submit, exact: true }),
    dialogAlerts: dialog.getByRole('alert'),
    /** The polite live region that announces a result. */
    status: main.locator('[role="status"], [aria-live="polite"]'),
    /** The warn alert of `errors.STALE_UPDATE` (a stale Order, or an answer that carries another request). */
    staleAlert: main.getByRole('alert').filter({ hasText: refundCopy.customerStale }),
    alerts: main.getByRole('alert'),
    /** Opens the dialog from **Request a refund** and checks its title and field. */
    open: async (): Promise<void> => {
      await ui.requestButton.click();
      await expect(ui.heading).toBeVisible();
      await expect(ui.field).toBeVisible();
    },
    /** Types `reason` into the open dialog without sending. */
    type: (reason: string) => ui.field.fill(reason),
    /** Types `reason` and presses **Submit**; the answer, awaited before the press so a fast answer is never missed. */
    submit: async (reason: string): Promise<Response> => {
      await ui.field.fill(reason);
      const answer = submitResponseWhere(page);
      await ui.submitButton.click();
      return answer;
    },
  };
  return ui;
}
export type RefundRequestUi = ReturnType<typeof refundRequestUi>;

/** What a spec chooses in the review dialog. */
export type ReviewInput = { outcome: RefundOutcome; amount?: string; reason: string };

/**
 * The staff Refund section of `/staff/orders/{orderId}`, its **Review refund** dialog and the Refunds tab (plan 8.2,
 * 8.3), on top of `collectionUi` (Payment disclosure, **Void collection**, the record dialog and the stale alert).
 * `review` opens the dialog, chooses the outcome, types the amount (Approve) and the reason, presses the primary
 * button and returns the answer (not checked; after a `409` it also waits for the reload that follows).
 */
export function staffRefundUi(page: Page) {
  const collection = collectionUi(page);
  const main = collection.main;
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('radio', { name: refundCopy.approve, exact: true }) });
  const total = (label: string, amount: string) => new RegExp(`${escapeRegExp(label)}\\s*${escapeRegExp(taka(amount))}`);
  const earlierRequests = (count: number) => main.locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: textPattern(refundCopy.earlierRequests(count)) }) });
  const polite = main.locator('[role="status"], [aria-live="polite"]');
  const ui = {
    ...collection,
    tabs: queueUi(page),
    /** The page's **Review refund** (never the dialog's). */
    reviewButton: main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${refundCopy.reviewButton}"]`),
    /** Any **Review refund** control on the page, button or link. */
    anyReview: main.getByText(refundCopy.reviewButton, { exact: true }),
    ownOrderLine: main.getByText(refundCopy.ownOrderLine, { exact: true }),
    voidLine: main.getByText(textPattern(refundCopy.voidUnavailable, true)),
    /** Ticket 36 (8.2): the void line once a refund was recorded against the cash. */
    refundedVoidLine: main.getByText(textPattern(refundCopy.voidUnavailableRefunded, true)),
    /** The three totals rows of the Refund section. */
    expectTotals: async (values: { completed: string; open: string; refundable: string }): Promise<void> => {
      await expect(main).toContainText(total(refundCopy.completed, values.completed));
      await expect(main).toContainText(total(refundCopy.open, values.open));
      await expect(main).toContainText(total(refundCopy.refundable, values.refundable));
    },
    earlierRequests,
    sourceLabel: (source: RefundSource) => main.getByText(source === 'CUSTOMER' ? refundCopy.sourceCustomer : refundCopy.sourceExcess),
    refundChip: (text: string) => main.locator('.chip').filter({ hasText: textPattern(text, true) }),
    reasonText: (reason: string) => main.getByText(reason),
    wentThroughAlert: main.getByRole('alert').filter({ hasText: refundCopy.wentThrough }),
    // review dialog
    dialog,
    heading: dialog.getByRole('heading'),
    group: dialog.getByRole('radiogroup', { name: refundCopy.decision, exact: true })
      .or(dialog.getByRole('group', { name: refundCopy.decision, exact: true })),
    approveRadio: dialog.getByRole('radio', { name: refundCopy.approve, exact: true }),
    rejectRadio: dialog.getByRole('radio', { name: refundCopy.reject, exact: true }),
    amount: dialog.getByLabel(/^Amount/),
    reason: dialog.getByLabel(/^Reason/),
    primary: dialog.getByRole('button', { name: /^(Approve( ৳.*)?|Reject request)$/ }),
    approveButton: (amount: string) => dialog.getByRole('button', { name: refundCopy.approveLabel(amount), exact: true }),
    rejectButton: dialog.getByRole('button', { name: refundCopy.rejectLabel, exact: true }),
    closeButton: dialog.getByRole('button', { name: refundCopy.close, exact: true }),
    dialogAlerts: dialog.getByRole('alert'),
    hint: (text: string) => dialog.getByText(text, { exact: true }),
    note: (text: string) => dialog.getByText(text, { exact: true }),
    /** The polite notice after a decision. */
    status: polite,
    /** Opens the review dialog from **Review refund**. */
    openReview: async (): Promise<void> => {
      await ui.reviewButton.click();
      await expect(dialog).toBeVisible();
      await expect(ui.approveRadio).toBeVisible();
    },
    /** Chooses the outcome and fills the given fields without sending. */
    fillReview: async (input: ReviewInput): Promise<void> => {
      await (input.outcome === 'APPROVE' ? ui.approveRadio : ui.rejectRadio).check();
      if (input.amount !== undefined) await ui.amount.fill(input.amount);
      await ui.reason.fill(input.reason);
    },
    /** Opens the dialog, fills it and presses the primary button; the answer (after a `409`, and its reload). */
    review: async (input: ReviewInput): Promise<Response> => {
      await ui.openReview();
      await ui.fillReview(input);
      const answer = reviewResponseWhere(page);
      const reloaded = answeredWhere(page, isStaffDetailRequest);
      reloaded.catch(() => undefined);
      await ui.primary.click();
      const response = await answer;
      if (response.status() === 409) await reloaded;
      return response;
    },
  };
  return ui;
}
export type StaffRefundUi = ReturnType<typeof staffRefundUi>;

/**
 * Opens (or reloads) the account detail of `order` after the network is idle, with its answer awaited around the
 * navigation and checked by `expectCustomerDetail` against `expected` (the widened detail keys of Ticket 35).
 */
export async function openCustomerOrder(page: Page, order: FixtureOrder, expected: CustomerPaymentExpectation):
  Promise<CustomerPayment> {
  const answered = detailResponseWhere(page);
  await settledGoto(page, orderHistoryRoutes.detailPage(order.orderId));
  return expectCustomerDetail(await expectCustomerJson(await answered), storedOrderOf(order.trackingNumber),
    { id: order.orderId, placedAt: order.placedAt }, expected);
}

/**
 * Reloads the guest tracking view after the network is idle and checks the `GET current` answer against `expected`
 * (`reloadGuestTracking` returns only its status).
 */
export async function reloadGuestOrder(page: Page, order: FixtureOrder, expected: CustomerPaymentExpectation):
  Promise<CustomerPayment> {
  await page.waitForLoadState('networkidle');
  const read = page.waitForResponse((response) => response.status() !== 401
    && new URL(response.url()).pathname === guestTrackingRoutes.current);
  await page.reload();
  return expectTrackedDetail(await expectCustomerJson(await read), storedOrderOf(order.trackingNumber),
    { placedAt: order.placedAt }, expected);
}

/**
 * The guest looks `order` up in the page (`trackOrder`) and the lookup (`204`) and the `GET current` that follows
 * (`200`, `payment` as `expected`) are checked. Returns the tracked payment.
 */
export async function trackWithRefund(page: Page, order: FixtureOrder & { password: string },
  expected: CustomerPaymentExpectation): Promise<CustomerPayment> {
  const answer = await trackOrder(page, order.trackingNumber, order.password);
  expect(answer.lookup.status(), 'the guest lookup status').toBe(204);
  expect(answer.current !== null, 'a GET current followed the lookup').toBe(true);
  return expectTrackedDetail(await expectCustomerJson(answer.current!), storedOrderOf(order.trackingNumber),
    { placedAt: order.placedAt }, expected);
}

/** Sends a customer submit (account or guest) for `order` and checks its `200` answer against `expected`. */
export type Sender = (order: FixtureOrder, reason: string, expected: CustomerPaymentExpectation) => Promise<CustomerPayment>;

/** The account submit of `session`'s Customer, checked as `expectAccountRefundAnswer`. */
export const accountSender = (session: ApiSession): Sender => async (order, reason, expected) =>
  expectAccountRefundAnswer(await refundApi(session).submit(order.orderId, submitBody({ reason })), order, expected);

/** The guest submit over `http` (a context holding the access cookie), checked as `expectGuestRefundAnswer`. */
export const guestSender = (http: APIRequestContext): Sender => async (order, reason, expected) =>
  expectGuestRefundAnswer(await guestRefundApi(http).submit(submitBody({ reason })), order, expected);

/**
 * A request that outlived a void (e2e plan E2E-35-16, 21), built through the API with every answer checked: `order` is
 * collected at its total and the Customer's request is pending; staff void the collection (cap 0, `minApproval`
 * `"0.01"`, `openRefund` 0.00); with `excess` the collection is recorded again at the total plus `excess` with a note (no
 * excess request is opened while the customer request is pending, C21; `minApproval` is `excess`, C31). Returns the
 * reason, the request's `requestedAt` and the total.
 */
export async function outlivedRequest(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor, send: Sender,
  options: { excess?: string; actor: string }): Promise<{ payable: string; reason: string; requestedAt: string }> {
  const collected = await refundableOrder(staff, order, assignee);
  const payable = collected.amount;
  const reason = syntheticRefundReason();
  const requested = await send(order, reason, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
  const requestedAt = requested.refund!.requestedAt;
  const pending = pendingCustomer(payable, reason);
  await expectCollectionAnswer(await collectionApi(staff).void(order.orderId,
    voidBody({ version: orderVersion(order.trackingNumber), reason: syntheticVoidReason() })), order, {
    entries: 1, voided: 1,
    refund: refundCheck({ openRefund: '0.00', refundable: '0.00', minApproval: '0.01', refunds: [pending] }),
  });
  if (options.excess !== undefined) {
    const amount = moneySum(payable, options.excess);
    const note = syntheticCollectionNote();
    await expectCollectionAnswer(await collectionApi(staff).record(order.orderId, recordBody({
      version: orderVersion(order.trackingNumber), amount, collectedAt: minuteFloor(deliveredAt(order.trackingNumber)), note,
    })), order, collectedExpectation(payable, amount, {
      entries: 2, voided: 1, actor: options.actor, note,
      refund: refundCheck({ openRefund: payable, refundable: options.excess, minApproval: options.excess, refunds: [pending] }),
    }));
  }
  return { payable, reason, requestedAt };
}

/**
 * Shows `trackingNumber`'s row in the Refunds tab and checks it is on the page the API reports (e2e plan section 4).
 * The tab is global; call it on a loaded queue. Returns the row.
 */
export async function showRefundRow(page: Page, session: ApiSession, trackingNumber: string) {
  const queue = queueUi(page);
  const hit = await findRefund(session, trackingNumber);
  expect(hit, 'the Order is listed under Refunds (API)').not.toBeNull();
  const shown = await queue.showRow(trackingNumber, 'REFUNDS');
  expect(shown.pageIndex, 'the row is on the page the API reports').toBe(hit!.pageIndex);
  await expect(queue.rowLink(trackingNumber)).toBeVisible();
  return shown;
}

/** Whether the Order is absent from the Refunds tab (API). */
export async function absentFromRefunds(session: ApiSession, trackingNumber: string): Promise<boolean> {
  return (await findRefund(session, trackingNumber)) === null;
}

/** An order total plus an excess, for the specs that record more than P. */
export const excessOver = (payable: string, excess: string): string => moneySum(payable, excess);

// ───────────────────────────────────────────── Ticket 36: record ─────────────────────────────────────────────

/**
 * Whether the Order is absent from the Refunds to send tab (API). The tab is global and lists approved, unrecorded
 * Orders only, so an Order leaves it when its Refund is recorded (and when an approval is rejected or withdrawn).
 */
export async function absentFromRefundsToSend(session: ApiSession, trackingNumber: string): Promise<boolean> {
  return (await findRefundToSend(session, trackingNumber)) === null;
}

/**
 * Shows `trackingNumber`'s row in the Refunds to send tab and checks it is on the page the API reports. The tab is
 * global; call it on a loaded queue. Returns the row.
 */
export async function showRefundToSendRow(page: Page, session: ApiSession, trackingNumber: string) {
  const queue = queueUi(page);
  const hit = await findRefundToSend(session, trackingNumber);
  expect(hit, 'the Order is listed under Refunds to send (API)').not.toBeNull();
  const shown = await queue.showRow(trackingNumber, 'REFUNDS_TO_SEND');
  expect(shown.pageIndex, 'the row is on the page the API reports').toBe(hit!.pageIndex);
  await expect(queue.rowLink(trackingNumber)).toBeVisible();
  return shown;
}

/** An `APPROVED` staff entry expectation: `requested` asked, `approved` approved by `decidedBy`. */
export function approvedEntry(requested: string, approved: string, decidedBy: string,
  source: RefundSource = 'CUSTOMER', customerReason?: string | null): RefundEntryExpectation {
  return {
    source, state: 'APPROVED', requestedAmount: requested, approvedAmount: approved, decidedBy,
    ...(customerReason === undefined ? {} : { customerReason }),
  };
}

/** A `COMPLETED` staff entry expectation: approved at `approved`, its evidence `refund`. */
export function completedEntry(requested: string, approved: string, decidedBy: string, refund: RefundRecordExpectation,
  source: RefundSource = 'CUSTOMER', customerReason?: string | null): RefundEntryExpectation {
  return {
    source, state: 'COMPLETED', requestedAmount: requested, approvedAmount: approved, decidedBy, refund,
    ...(customerReason === undefined ? {} : { customerReason }),
  };
}

/**
 * The expectation of a staff `payment` of an Order collected at `amount` against `payable` whose refund keys are `refund`
 * (`expectPayment` with the refund check), for the page-object detail checks. Like `collectedPaymentExpectation` but
 * with the refund keys given, because a recorded Refund changes them.
 */
export function refundedPaymentExpectation(payable: string, amount: string, refund: StaffRefundExpectation,
  actor?: string): PaymentExpectation {
  const over = minorUnits(amount) - minorUnits(payable);
  return {
    state: 'COLLECTED', collected: amount, excess: over > 0n ? moneyOf(over) : '0.00', entries: 1, voided: 0,
    active: { amount, actor }, refund: refundCheck(refund),
  };
}

/** What `approvedRefund` returns: the request as the customer sent it and the approval staff gave. */
export type ApprovedRefund = {
  /** The customer's reason and the request's `requestedAt`. */
  reason: string; requestedAt: string;
  /** The staff reason, the approved amount and the approval's `decidedAt` (the record dialog's summary time). */
  decisionReason: string; amount: string; decidedAt: string;
  /** The Order's collected amount (C) and the Refunds recorded before this approval (R). */
  collected: string; refunded: string;
  /** The staff entries after the approval: `earlier` plus this one, oldest first. */
  entries: RefundEntryExpectation[];
};

/**
 * One request-and-approval cycle through the API with every answer checked: `send` submits the customer's request for
 * the whole refundable cash (`collected - refunded`, Q3) and `approver` approves `options.amount`. The Order must be
 * collected at its total with no open request (no excess): a spec with an excess builds its own steps. `earlier` is
 * the staff entries already on the Order (completed cycles), whose Refunds make R. Returns what the specs compare.
 */
export async function approvedRefund(approver: ApiSession, approverName: string, send: Sender, order: FixtureOrder,
  collected: CollectedOrder, options: { amount: string; earlier?: RefundEntryExpectation[]; reason?: string; decisionReason?: string }):
  Promise<ApprovedRefund> {
  const earlier = options.earlier ?? [];
  const refundedUnits = earlier.reduce((sum, entry) => sum + (entry.refund ? minorUnits(entry.refund.amount) : 0n), 0n);
  const refunded = moneyOf(refundedUnits);
  const payable = storedOrderOf(order.trackingNumber).originalTotal;
  expect(collected.amount === payable, 'approvedRefund needs an Order collected at its total').toBe(true);
  const refundable = moneyOf(minorUnits(collected.amount) - refundedUnits);
  const reason = options.reason ?? syntheticRefundReason();
  const decisionReason = options.decisionReason ?? syntheticDecisionReason();
  const requested = await send(order, reason, {
    paid: collected.amount, refunded, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
  });
  const requestedAt = requested.refund!.requestedAt;
  const left = moneyOf(minorUnits(refundable) - minorUnits(options.amount));
  const entry = approvedEntry(refundable, options.amount, approverName, 'CUSTOMER', reason);
  const entries = [...earlier, entry];
  const detail = await expectStaffDetailResponse(await refundApi(approver).review(order.orderId, reviewBody({
    version: orderVersion(order.trackingNumber), outcome: 'APPROVE', amount: options.amount, reason: decisionReason,
  })), storedOrderOf(order.trackingNumber), {
    id: order.orderId, version: orderVersion(order.trackingNumber),
    payment: refundedPaymentExpectation(payable, collected.amount, {
      refunded, openRefund: options.amount, refundable: left, refunds: entries,
    }),
  });
  const decidedAt = ((detail.payment.refunds ?? []) as StaffRefundEntry[]).at(-1)?.decidedAt ?? null;
  expect(decidedAt !== null, 'the approved entry carries decidedAt').toBe(true);
  return {
    reason, requestedAt, decisionReason, amount: options.amount, decidedAt: decidedAt!, collected: collected.amount, refunded,
    entries,
  };
}

/** The I1 order total (Impl C1): the plain Product costs this less the illustrative delivery fee. */
export const recordOrderTotal = '1040.00';

/** A fresh Category with the plain Product priced so a plain Order totals `recordOrderTotal` (delivery fee included). */
export async function seedRecordProducts(admin: Parameters<typeof seedReviewProducts>[0], label: string): Promise<ReviewProducts> {
  return seedReviewProducts(admin, label, { flagged: '26.00', plain: moneyDifference(recordOrderTotal, illustrativeDeliveryFee) });
}

/** What `recordedRefund` returns: the staff entries after the record, the money handed back so far and what is refundable. */
export type RecordedRefund = { entries: RefundEntryExpectation[]; refunded: string; refundable: string };

/**
 * What the Order looks like once `approval` is recorded as `input` by `recorderName` (no request is sent): the entries with
 * the last one `COMPLETED`, `refunded` R + amount and `refundable` C - R - amount. Pure; for a record made in the browser.
 */
export function expectedRecord(approval: ApprovedRefund, recorderName: string,
  input: { amount: string; refundedOn: string; reference: string; note?: string | null }): RecordedRefund {
  const refundedUnits = minorUnits(approval.refunded) + minorUnits(input.amount);
  const open = approval.entries[approval.entries.length - 1];
  return {
    entries: [...approval.entries.slice(0, -1), {
      ...open, state: 'COMPLETED',
      refund: { amount: input.amount, refundedOn: input.refundedOn, reference: input.reference, note: input.note ?? null, recordedBy: recorderName },
    }],
    refunded: moneyOf(refundedUnits),
    refundable: moneyOf(minorUnits(approval.collected) - refundedUnits),
  };
}

/**
 * The record of `input` on the approval `approval` (`approvedRefund`) by `recorder` through the API, with the answer
 * checked: the staff detail of an Order collected at its total whose last entry is now `COMPLETED` with the evidence,
 * `openRefund` `0.00`, no `minApproval`, `refunded` R + amount and `refundable` C - R - amount; the version moved once.
 * `note` defaults to `null`; a short record passes one.
 */
export async function recordedRefund(recorder: ApiSession, recorderName: string, order: CollectedOrder, approval: ApprovedRefund,
  input: { amount: string; refundedOn: string; reference: string; note?: string | null }): Promise<RecordedRefund> {
  const { entries, refunded, refundable } = expectedRecord(approval, recorderName, input);
  const version = orderVersion(order.trackingNumber);
  const answer = await refundApi(recorder).record(order.orderId, refundRecordBody({ version, ...input }));
  await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber), {
    id: order.orderId, version: orderVersion(order.trackingNumber),
    payment: refundedPaymentExpectation(approval.collected, approval.collected, {
      refunded, openRefund: '0.00', refundable, minApproval: null, refunds: entries,
    }),
  });
  expect(orderVersion(order.trackingNumber), 'the record bumped the version once').toBe(version + 1);
  return { entries, refunded, refundable };
}

/** The staff `payment` expectation while `approval` is approved and not yet recorded (`refunded` = R of earlier cycles). */
export function approvedPayment(approval: ApprovedRefund, actor?: string): PaymentExpectation {
  const left = moneyOf(minorUnits(approval.collected) - minorUnits(approval.refunded) - minorUnits(approval.amount));
  return refundedPaymentExpectation(approval.collected, approval.collected, {
    refunded: approval.refunded, openRefund: approval.amount, refundable: left, refunds: approval.entries,
  }, actor);
}

/** The staff `payment` expectation after `recorded` of an Order collected at `collected`. */
export function recordedPayment(collected: string, recorded: RecordedRefund, actor?: string): PaymentExpectation {
  return refundedPaymentExpectation(collected, collected, {
    refunded: recorded.refunded, openRefund: '0.00', refundable: recorded.refundable, minApproval: null, refunds: recorded.entries,
  }, actor);
}

/** The customer `payment` expectation while `approval` is approved and not yet recorded ("approved, not sent yet"). */
export function approvedCustomer(paid: string, approval: ApprovedRefund): CustomerPaymentExpectation {
  return {
    paid, refunded: approval.refunded, canRequestRefund: false,
    refund: { state: 'APPROVED', amount: approval.amount, reason: approval.reason, requestedAt: approval.requestedAt },
  };
}

/** The customer `payment` expectation after `recorded`: `REFUNDED` with the last Refund, the button back while money is left. */
export function refundedCustomer(paid: string, recorded: RecordedRefund, reason: string | null): CustomerPaymentExpectation {
  const last = recorded.entries[recorded.entries.length - 1].refund!;
  return {
    paid, refunded: recorded.refunded, canRequestRefund: minorUnits(recorded.refundable) > 0n,
    refund: { state: 'REFUNDED', amount: last.amount, reason, refundedOn: last.refundedOn },
  };
}

const monthDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
/** A calendar date `YYYY-MM-DD` as the pages print it ("13 Dec 2026"), without shifting it through any timezone. Pure. */
export function refundDateLabel(isoDate: string): string {
  expect(datePattern.test(isoDate), 'refundDateLabel needs a calendar date').toBe(true);
  return monthDay.format(new Date(`${isoDate}T12:00:00Z`));
}

/** What a spec types into the record dialog; a field left out keeps its prefilled value. */
export type RecordRefundInput = { amount?: string; date?: string; reference?: string; note?: string };

/**
 * The staff **Record refund sent** parts of `/staff/orders/{orderId}` (implementation plan 8.2): the page's button
 * (shown only for an approved entry, never while it is reloading or on an own Order), the dialog with its summary,
 * fields, hints, the always-on final line and the primary **Record ৳X sent**, the evidence line and the notice. The
 * totals, chips, void lines, the review dialog and the stale alert are `staffRefundUi`'s. `record` fills the dialog,
 * presses the primary and returns the command answer (not checked, so a refusal can be asserted; after a `409` it also
 * waits for the reload that follows).
 */
export function recordRefundUi(page: Page) {
  const staff = staffRefundUi(page);
  const main = staff.main;
  const dialog = page.getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: textPattern(refundCopy.recordTitle, true) }) });
  const polite = main.locator('[role="status"], [aria-live="polite"]');
  const field = (label: string) => dialog.getByLabel(new RegExp(`^${escapeRegExp(label)}`));
  const ui = {
    staff,
    main,
    /** The page's **Record refund sent** (never the dialog's title). */
    recordButton: main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${refundCopy.recordButton}"]`),
    /** Any Record control on the page, button or link, outside a dialog. */
    anyRecord: main.getByText(refundCopy.recordButton, { exact: true }),
    /** The evidence line of a completed entry. */
    evidence: (amount: string, date: string, actor: string, reference: string) =>
      main.getByText(refundCopy.evidence(amount, date, actor, reference)),
    anyEvidence: main.getByText(/^Refunded ৳.+ on .+ by .+ · Ref: /),
    /** The entry chip "Refunded" (staff wording, no amount). */
    refundedChip: staff.refundChip(refundCopy.chipRefundedStaff),
    // dialog
    dialog,
    heading: dialog.getByRole('heading', { name: textPattern(refundCopy.recordTitle, true) }),
    summary: (amount: string, actor: string, time: string) => dialog.getByText(refundCopy.recordSummary(amount, actor, time)),
    amount: field(refundCopy.recordAmountLabel),
    date: dialog.getByLabel(refundCopy.recordDateLabel, { exact: true }),
    reference: field(refundCopy.recordReferenceLabel),
    note: field(refundCopy.recordNoteLabel),
    hint: (text: string) => dialog.getByText(text, { exact: true }),
    referenceHint: dialog.getByText(refundCopy.recordReferenceHint, { exact: true }),
    finalLine: dialog.getByText(refundCopy.recordFinal, { exact: true }),
    restCloses: (rest: string) => dialog.getByText(refundCopy.recordRestCloses(rest), { exact: true }),
    anyRestCloses: dialog.getByText(/^The remaining ৳.+ of this approval will close\./),
    primary: (amount: string) => dialog.getByRole('button', { name: refundCopy.recordPrimary(amount), exact: true }),
    anyPrimary: dialog.getByRole('button', { name: /^Record\b/ }),
    closeButton: dialog.getByRole('button', { name: refundCopy.close, exact: true }),
    alerts: dialog.getByRole('alert'),
    // notices
    recordedNotice: polite.filter({ hasText: refundCopy.refundRecorded }),
    wentThroughAlert: main.getByRole('alert').filter({ hasText: refundCopy.refundRecordWentThrough }),
    /** The alert inside the dialog that `field`'s `aria-describedby` names (the inline error), asserted and returned. */
    fieldAlert: async (target: Locator, what: string): Promise<Locator> => {
      await expect(target, `${what}: the field is marked invalid`).toHaveAttribute('aria-invalid', 'true');
      const ids = ((await target.getAttribute('aria-describedby')) ?? '').split(/\s+/).filter(Boolean);
      const alert = dialog.getByRole('alert').filter({ hasText: /\S/ });
      const linked: string[] = [];
      for (const id of ids) {
        if (await alert.and(page.locator(`[id="${id}"]`)).count() > 0) linked.push(id);
      }
      expect(linked.length > 0, `${what}: aria-describedby names an alert`).toBe(true);
      return dialog.locator(`[id="${linked[0]}"]`);
    },
    /** Opens the dialog from **Record refund sent** and checks its title and the always-on final line. */
    open: async (): Promise<void> => {
      await ui.recordButton.click();
      await expect(ui.heading).toBeVisible();
      await expect(ui.finalLine).toBeVisible();
    },
    /** Fills the given fields (the others keep their prefill) without sending anything. */
    fill: async (input: RecordRefundInput): Promise<void> => {
      if (input.amount !== undefined) await ui.amount.fill(input.amount);
      if (input.date !== undefined) await ui.date.fill(input.date);
      if (input.reference !== undefined) await ui.reference.fill(input.reference);
      if (input.note !== undefined) await ui.note.fill(input.note);
    },
    /**
     * Presses the primary of `amount` (the amount in its label, so the press fails if the amount typed differs) after the
     * answer is awaited, so a fast answer is never missed; the answer, and after a `409` the reload that follows.
     */
    press: async (amount: string): Promise<Response> => {
      const answer = recordResponseWhere(page);
      const reloaded = answeredWhere(page, isStaffDetailRequest);
      reloaded.catch(() => undefined);
      await ui.primary(amount).click();
      const response = await answer;
      if (response.status() === 409) await reloaded;
      return response;
    },
    /** Fills the open dialog and presses the primary; `input.amount` (default: the prefilled `amount`) names the primary. */
    record: async (input: RecordRefundInput, amount: string): Promise<Response> => {
      await ui.fill(input);
      return ui.press(input.amount ?? amount);
    },
  };
  return ui;
}
export type RecordRefundUi = ReturnType<typeof recordRefundUi>;
