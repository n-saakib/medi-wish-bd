import { randomBytes } from 'node:crypto';
import { expect, type APIRequestContext, type APIResponse, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { errorMessages, type ApiSession } from './apiSession';
import { csrfToken } from './checkoutSupport';
import {
  collectedExpectation, collectedOrder, collectionApi, collectionRows, collectionUi, deliveredAt, expectCollectionAnswer,
  minuteFloor, moneyDifference, moneyOf, moneySum, recordBody, syntheticCollectionNote, syntheticVoidReason, voidBody,
  type CollectedOrder,
} from './codCollectionSupport';
import { answeredWhere, countDispatchCommands, settledGoto, type DeliveryActor } from './dispatchSupport';
import type { FixtureOrder } from './manualReviewSupport';
import { detailResponseWhere, expectOrderDetail, orderHistoryRoutes } from './orderHistorySupport';
import { expectTrackedOrder, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import {
  acceptedSnapshot, checkedTrackingNumber, expectInstant, findInQueue, isStaffDetailRequest, minorUnits, orderIdSql, orderVersion, queueUi,
  staffOrdersCopy, statusEvents, storedOrderOf, type PaymentExpectation, type QueueHit, type StaffPayment,
} from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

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
 * Privacy: assertion and error messages name the step or the key, never an amount, reason or Tracking Number.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The three routes of implementation plan A1-A3 and the Refunds tab's query (A4). */
export const refundRoutes = {
  submit: (orderId: string) => `/api/user/me/orders/${orderId}/refund-request`,
  guestSubmit: '/api/guest-orders/current/refund-request',
  review: (orderId: string) => `/api/staff/orders/${orderId}/refund/review`,
  tabQuery: (page = 0) => `?refund=PENDING&page=${page}`,
} as const;

export const refundStaffStates = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const;
export type RefundState = (typeof refundStaffStates)[number];
export const refundCustomerStates = ['REQUESTED', 'APPROVED', 'REJECTED'] as const;
export type CustomerRefundState = (typeof refundCustomerStates)[number];
export const refundSources = ['CUSTOMER', 'COLLECTION_EXCESS'] as const;
export type RefundSource = (typeof refundSources)[number];
export const refundOutcomes = ['APPROVE', 'REJECT'] as const;
export type RefundOutcome = (typeof refundOutcomes)[number];
export const refundEventTypes = ['REFUND_REQUESTED', 'REFUND_APPROVED', 'REFUND_REJECTED'] as const;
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
  approveNote: 'An approval is final and blocks voiding this cash until the refund is recorded.',
  reasonHintReject: 'The customer will see this reason.',
  reasonHintApprove: 'Staff only.',
  approveLabel: (amount: string) => `Approve ${taka(amount)}`,
  rejectLabel: 'Reject request',
  voidUnavailable: 'Void isn\'t available while a refund is approved against this cash.',
  ownOrderLine: 'Another staff member must decide refunds on your own order.',
  wentThrough: 'Your decision went through.',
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
export const customerPaymentKeyOrder = ['paid', 'canRequestRefund', 'refund'];
export const customerRefundKeyOrder = ['state', 'amount', 'reason', 'decisionReason', 'requestedAt', 'earlierRejectionReason'];
/** One staff `refunds[]` entry (A7), in key order. */
export const staffRefundEntryKeyOrder = [
  'id', 'source', 'state', 'requestedAmount', 'customerReason', 'requestedAt', 'approvedAmount', 'decisionReason', 'decidedBy',
  'decidedAt',
];
/** Keys that never appear under a customer `payment`, at any depth: ids, actors and sources of the staff side. */
export const forbiddenCustomerRefundKeys = [
  'id', 'source', 'decidedBy', 'decidedAt', 'requestedAmount', 'approvedAmount', 'customerReason', 'requestedBy',
  'actor', 'username', 'orderVersion',
];

// ───────────────────────────────────────────── Bodies ─────────────────────────────────────────────

export type SubmitBody = { reason: string };
export type ReviewBody = { version: number; outcome: RefundOutcome; amount?: string; reason: string };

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
 * The account and staff refund routes over `session`; each returns the raw response. `submit` and `review` send `body`
 * as JSON exactly as given (a spec builds the body it wants, including a malformed one); `raw` sends any method, path,
 * body and headers (a wrong content type, no Bearer with `token` null); `tab` reads the Refunds tab's page.
 */
export function refundApi(session: ApiSession) {
  const json = { 'Content-Type': 'application/json' };
  const post = (path: string, body: unknown) => session.call('POST', path, { data: JSON.stringify(body), headers: json });
  return {
    submit: (orderId: string, body: unknown) => post(refundRoutes.submit(orderId), body),
    review: (orderId: string, body: unknown) => post(refundRoutes.review(orderId), body),
    tab: (page = 0) => session.call('GET', `/api/staff/orders${refundRoutes.tabQuery(page)}`),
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
  /** The approved amount, `null` unless `APPROVED`. */
  amount?: string | null;
  reason?: string | null;
  decisionReason?: string | null;
  /** Q22(b): the staff reason of the rejection that opened this excess request, else `null` (the default). */
  earlierRejectionReason?: string | null;
  requestedAt?: string;
};
export type CustomerPaymentExpectation = {
  paid: string | null; canRequestRefund: boolean; refund?: CustomerRefundExpectation | null;
};
export type CustomerRefund = {
  state: CustomerRefundState; amount: string | null; reason: string | null; decisionReason: string | null;
  requestedAt: string; earlierRejectionReason: string | null;
};
export type CustomerPayment = { paid: string | null; canRequestRefund: boolean; refund: CustomerRefund | null };

/**
 * Asserts a customer `payment` of A6 and returns it typed: keys `paid, canRequestRefund, refund` in order; `refund`
 * `null` or exactly `state, amount, reason, decisionReason, requestedAt, earlierRejectionReason` in order; no id, actor
 * or source at any depth; the A6 consistency rules (`canRequestRefund` only with `paid` and no open request, `APPROVED`
 * exactly with an `amount` not above `paid`, `decisionReason` exactly for `REJECTED`, `earlierRejectionReason` only
 * with `REQUESTED` and a null `reason`); then `expected` (`refund` default `null`, `earlierRejectionReason` default
 * `null`). Pure; messages name the field, never a value.
 */
export function expectCustomerPayment(payment: unknown, expected: CustomerPaymentExpectation): CustomerPayment {
  const view = expectOrderedKeys(payment, customerPaymentKeyOrder, 'customer payment') as unknown as CustomerPayment;
  expect(allKeys(payment).filter((key) => forbiddenCustomerRefundKeys.includes(key)),
    'no staff-side key under the customer payment').toEqual([]);
  if (view.paid !== null) expectMoney(view.paid, 'paid');
  expect(typeof view.canRequestRefund, 'canRequestRefund is a boolean').toBe('boolean');
  if (view.refund !== null) {
    const refund = expectOrderedKeys(view.refund, customerRefundKeyOrder, 'customer refund') as unknown as CustomerRefund;
    expect(refundCustomerStates.includes(refund.state), 'the refund state is known').toBe(true);
    expectInstant(refund.requestedAt, 'refund requestedAt');
    expectReasonOrNull(refund.reason, 'reason');
    expectReasonOrNull(refund.decisionReason, 'decisionReason');
    expectReasonOrNull(refund.earlierRejectionReason, 'earlierRejectionReason');
    expect(refund.state === 'APPROVED', 'APPROVED exactly with an amount').toBe(refund.amount !== null);
    if (refund.amount !== null) {
      expectMoney(refund.amount, 'refund amount');
      expect(view.paid !== null && minorUnits(refund.amount) <= minorUnits(view.paid), 'an approved amount is within paid')
        .toBe(true);
    }
    expect(refund.state === 'REJECTED', 'decisionReason exactly for REJECTED').toBe(refund.decisionReason !== null);
    if (refund.earlierRejectionReason !== null) {
      expect(refund.state === 'REQUESTED' && refund.reason === null,
        'an earlier rejection rides only on a REQUESTED excess request').toBe(true);
    }
  }
  if (view.canRequestRefund) {
    expect(view.paid !== null && (view.refund === null || view.refund.state === 'REJECTED'),
      'the button is offered only with money paid and no open request').toBe(true);
  }
  expect(view.paid === expected.paid, 'the expected paid amount').toBe(true);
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
    if (want.requestedAt !== undefined) {
      expect(Date.parse(refund.requestedAt) === Date.parse(want.requestedAt), 'the expected requestedAt').toBe(true);
    }
  }
  return view;
}

/** `expectOrderDetail` for an account detail whose `payment` (A6) is checked by `expectCustomerPayment`. */
export function expectCustomerDetail(body: unknown, stored: ReturnType<typeof storedOrderOf>,
  options: { id: string; placedAt: string }, payment: CustomerPaymentExpectation): CustomerPayment {
  expect(isObject(body), 'the detail is a JSON object').toBe(true);
  const { payment: actual, ...rest } = body as Record<string, unknown>;
  expectOrderDetail(rest, stored, options);
  return expectCustomerPayment(actual, payment);
}

/** `expectTrackedOrder` for a guest `current` body whose `payment` is checked by `expectCustomerPayment`. */
export function expectTrackedDetail(body: unknown, stored: ReturnType<typeof storedOrderOf>,
  options: { placedAt: string }, payment: CustomerPaymentExpectation): CustomerPayment {
  expect(isObject(body), 'the tracked Order is a JSON object').toBe(true);
  const { payment: actual, ...rest } = body as Record<string, unknown>;
  expectTrackedOrder(rest, stored, options);
  return expectCustomerPayment(actual, payment);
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

export type StaffRefundEntry = {
  id: string; source: RefundSource; state: RefundState; requestedAmount: string; customerReason: string | null;
  requestedAt: string; approvedAmount: string | null; decisionReason: string | null; decidedBy: string | null;
  decidedAt: string | null;
};
export type RefundEntryExpectation = {
  source: RefundSource; state: RefundState; requestedAmount?: string; customerReason?: string | null;
  approvedAmount?: string | null; decisionReason?: string | null;
  /** The deciding staff username (`null` for a pending entry or a removed user). */
  decidedBy?: string | null;
};
export type StaffRefundExpectation = {
  /** Default `0.00` (Ticket 36 completes refunds). */
  refunded?: string;
  /** Default `0.00`; a spec with an open request passes it (5.2: pending `min(requested, max(0, C - R))`, approved the amount). */
  openRefund?: string;
  /** Default: the 5.2 value for the given `openRefund` (`max(0, C - R - O)`). */
  refundable?: string;
  /** Default `null`, or `"0.01"` when an entry is `PENDING_REVIEW` (the common case; a floor is passed in). */
  minApproval?: string | null;
  /** Default `false`. */
  ownOrder?: boolean;
  /** Default `[]`. Oldest first. */
  refunds?: RefundEntryExpectation[];
};

/**
 * Asserts the refund part of a staff `payment` (A7) and returns the entries: the keys `refunded, openRefund, refundable,
 * minApproval, ownOrder, refunds` (checked in order by `expectPayment` once `refund` is passed); money strings; entries
 * with exact keys in order, a `Z` instant for `requestedAt`, `requestedAt` not decreasing; the entry fields agree with
 * `state` (the CHECK of section 6); at most one open (`PENDING_REVIEW` or `APPROVED`) entry; `openRefund` and
 * `refundable` equal the 5.2 values from `collected`, `refunded` and the open entry; `minApproval` `null` exactly
 * without a `PENDING_REVIEW` entry, else at least 0.01, `"0.01"` unless the pending entry is a `CUSTOMER` one and it
 * equals `excess`, and never above max(0.01, cap); `ownOrder` a boolean. Then `expected`, which is never derived from
 * the body. Pure.
 */
export function expectStaffRefunds(payment: StaffPayment, expected: StaffRefundExpectation = {}): StaffRefundEntry[] {
  const refunded = payment.refunded;
  expectMoney(refunded, 'refunded');
  expectMoney(payment.openRefund, 'openRefund');
  expectMoney(payment.refundable, 'refundable');
  expect(typeof payment.ownOrder, 'ownOrder is a boolean').toBe('boolean');
  expect(Array.isArray(payment.refunds), 'refunds is an array').toBe(true);
  const entries = payment.refunds as StaffRefundEntry[];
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
    expect(entry.state === 'APPROVED', `refund ${index} approvedAmount exactly when APPROVED`).toBe(entry.approvedAmount !== null);
    if (entry.approvedAmount !== null) {
      expectMoney(entry.approvedAmount, `refund ${index} approvedAmount`);
      expect(minorUnits(entry.approvedAmount) > 0n, `refund ${index} approvedAmount is positive`).toBe(true);
    }
    expect(entry.state === 'APPROVED' || entry.state === 'REJECTED', `refund ${index} decisionReason exactly when decided with one`)
      .toBe(entry.decisionReason !== null);
    expectReasonOrNull(entry.decisionReason, `refund ${index} decisionReason`);
    expect(entry.state === 'PENDING_REVIEW', `refund ${index} decidedAt exactly when decided`).toBe(entry.decidedAt === null);
    if (entry.decidedAt !== null) expectInstant(entry.decidedAt, `refund ${index} decidedAt`);
    if (entry.decidedAt === null) expect(entry.decidedBy, `refund ${index} has no decider while pending`).toBeNull();
    expect(entry.decidedBy === null || (typeof entry.decidedBy === 'string' && entry.decidedBy.length > 0),
      `refund ${index} decidedBy`).toBe(true);
    if (entry.state === 'WITHDRAWN') expect(entry.source, `refund ${index} only an excess request is withdrawn`).toBe('COLLECTION_EXCESS');
    if (index > 0) {
      expect(Date.parse(entry.requestedAt) >= Date.parse(entries[index - 1].requestedAt),
        `refund ${index} follows refund ${index - 1}`).toBe(true);
    }
  }
  const open = entries.filter((entry) => entry.state === 'PENDING_REVIEW' || entry.state === 'APPROVED');
  expect(open.length <= 1, 'at most one open refund').toBe(true);
  const collected = minorUnits(payment.collected);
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
  const pending = entries.filter((entry) => entry.state === 'PENDING_REVIEW');
  expect(payment.minApproval === null, 'minApproval is null exactly without a pending request').toBe(pending.length === 0);
  if (payment.minApproval !== null && payment.minApproval !== undefined) {
    expectMoney(payment.minApproval, 'minApproval');
    const floor = minorUnits(payment.minApproval);
    expect(floor >= 1n && floor <= (cap > 1n ? cap : 1n), 'minApproval is between 0.01 and the cap').toBe(true);
    const excess = minorUnits(payment.excess);
    expect(payment.minApproval === '0.01' || (pending[0].source === 'CUSTOMER' && floor === excess),
      'minApproval is 0.01 unless a customer request sits on an unhandled excess').toBe(true);
  }

  expect(refunded === (expected.refunded ?? '0.00'), 'the expected refunded amount').toBe(true);
  expect(payment.openRefund === (expected.openRefund ?? '0.00'), 'the expected openRefund').toBe(true);
  if (expected.refundable !== undefined) expect(payment.refundable === expected.refundable, 'the expected refundable').toBe(true);
  const wantEntries = expected.refunds ?? [];
  const wantFloor = expected.minApproval !== undefined ? expected.minApproval
    : (wantEntries.some((entry) => entry.state === 'PENDING_REVIEW') ? '0.01' : null);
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

/** The account or guest submit (`POST .../refund-request`) on the API origin. */
export const isRefundSubmitRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && (accountSubmitPath.test(url.pathname) || url.pathname === refundRoutes.guestSubmit);
/** `POST /api/staff/orders/{orderId}/refund/review` on the API origin. */
export const isRefundReviewRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && reviewPath.test(url.pathname);

/** The next answered (not `401`) submit response of the page; start it before the action. */
export function submitResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRefundSubmitRequest);
}
/** The next answered (not `401`) review response of the page; start it before the action. */
export function reviewResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRefundReviewRequest);
}

/** Counts the page's refund commands by kind (`submit`, `review`) and the dispatch commands Ticket 40 and 41 count. */
export function countRefundCommands(page: Page) {
  return countDispatchCommands(page, [['submit', isRefundSubmitRequest], ['review', isRefundReviewRequest]]);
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
    anyChip: main.locator('.chip').filter({ hasText: /^\s*Refund (requested|approved|not approved)/ }),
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
