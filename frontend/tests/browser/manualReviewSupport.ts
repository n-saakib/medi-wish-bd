import { randomBytes } from 'node:crypto';
import { expect, type APIRequest, type APIRequestContext, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { createCategory, token, type ApiActor, type Product } from './catalogSupport';
import { seedCartProduct, type QuoteRequestLine } from './cartSupport';
import {
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, syntheticRecipient, type Recipient,
} from './checkoutSupport';
import { forbiddenOrderKeys, orderHistoryCopy } from './orderHistorySupport';
import { word } from './searchSupport';
import {
  acceptedSnapshot, checkedTrackingNumber, forbiddenStaffOrderKeys, javaStrip, orderIdSql, queueQuery, reasonMaxLength,
  staffDetailUi, staffOrderRoutes, staffOrdersCopy, type AcceptedOrder, type ReviewDecision, type ReviewState,
  type StaffOrderDetail,
} from './staffOrdersSupport';
import type { Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 37 manual Order review helpers for the browser specs (e2e plan §5): the approve and reject routes, the copy of
 * implementation plan §4.6 and §7.2, the review block and rejected-Order checks, an API client, flagged, mixed and plain
 * Order builders, SQL readers by Tracking Number, request matchers and the page object of the Manual review card and
 * its dialogs. Ticket 34's queue, detail and Review tab helpers stay in `staffOrdersSupport.ts`.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The review routes of implementation plan §4.1. The queue's Review tab is `?review=PENDING`. */
export const reviewRoutes = {
  approve: staffOrderRoutes.approve,
  reject: staffOrderRoutes.reject,
  queue: (page = 0) => `${staffOrderRoutes.queue}${queueQuery('REVIEW', page)}`,
} as const;

/**
 * The English `manualReview` strings of implementation plan §7.2 and the `ORDER_REJECTED` texts of §4.6. The plan does
 * not give `manualReview.wentThrough`; T3 chose "Your decision went through." after Ticket 34's "Your confirmation went
 * through." (e2e page, Deviations).
 */
export const manualReviewCopy = {
  card: 'Manual review',
  cardText: 'This order contains products marked for review. Approve after your manual check, or reject the whole order.',
  approve: 'Approve',
  reject: 'Reject order',
  approveTitle: 'Approve this order?',
  approveBody: 'You have checked the products marked for review. The approval covers the order\'s current contents; '
    + 'a later change to those products needs a new review.',
  keepReviewing: 'Keep reviewing',
  rejectTitle: 'Reject this order?',
  rejectBody: 'The whole order is cancelled and the customer is sent the reason as written. This can\'t be undone.',
  reasonLabel: 'Reason (sent to the customer as written)',
  counter: (units: number) => `${units}/${reasonMaxLength}`,
  keepOrder: 'Keep order',
  approved: 'Order approved.',
  rejected: 'Order rejected and cancelled.',
  checkReason: 'Check the reason and try again.',
  wentThrough: 'Your decision went through.',
  /** `notification.ORDER_REJECTED.sms` and `.email.body` (owner OQ3). */
  rejectionText: (trackingNumber: string, reason: string) =>
    `Medi Wish: your order ${trackingNumber} was not approved and has been cancelled. Reason: ${reason}`,
  /** `notification.ORDER_REJECTED.email.subject`. */
  rejectionSubject: (trackingNumber: string) => `Your Medi Wish order ${trackingNumber} was not approved`,
  /** The customer views' only rejection text (owner OQ4). */
  customerStatus: orderHistoryCopy.statusCancelled,
} as const;

/**
 * Keys a Customer or guest projection never carries (e2e plan §5): the review keys, Ticket 33's internal keys
 * (including `genericName`) and Ticket 34's staff-only and profile keys.
 */
export const forbiddenReviewKeys = [...new Set([
  'review', 'reviews', 'reason', 'actor', 'decision', 'contentsRevision', ...forbiddenOrderKeys, ...forbiddenStaffOrderKeys,
])];

/** Text a Customer or guest view never shows: each rejection reason and the notice's "not approved" wording. */
export function forbiddenReviewText(reasons: string[]): string[] {
  return [...reasons, 'not approved'];
}

// `javaStrip` lives in `staffOrdersSupport.ts` (its review-entry check needs it, without a circular import).
export { javaStrip };

/** The length the server checks (D10): UTF-16 code units after `javaStrip`, so an emoji counts 2. Pure. */
export function reasonUnits(text: string): number {
  return javaStrip(text).length;
}

/** A distinctive synthetic reason (never a real person or prescription), so a scan can find it anywhere. */
export function syntheticReason(): string {
  return `Synthetic check ${randomBytes(4).toString('hex')}: stock could not be confirmed`;
}

// ───────────────────────────────────────────── Checks ─────────────────────────────────────────────

export type ExpectedDecision = {
  decision: ReviewDecision; contentsRevision: number; actor?: string; reason?: string | null;
};

/**
 * Asserts a checked staff detail's review block (e2e plan §5): `review` and the `reviews` entries in order with their
 * decision, revision and, when given, actor (a boolean check, so a username is never printed) and reason (`null` on
 * an approval). Returns the entries. Pure.
 */
export function expectReviewBlock(detail: StaffOrderDetail,
  expected: { review: ReviewState; decisions: ExpectedDecision[] }): StaffOrderDetail['reviews'] {
  expect(detail.review, 'the review state').toBe(expected.review);
  expect(detail.reviews.map(({ decision, contentsRevision }) => ({ decision, contentsRevision })), 'the decisions')
    .toEqual(expected.decisions.map(({ decision, contentsRevision }) => ({ decision, contentsRevision })));
  for (const [index, entry] of expected.decisions.entries()) {
    const actual = detail.reviews[index];
    expect(/Z$/.test(actual.at), `decision ${index} is a UTC instant`).toBe(true);
    if (entry.actor !== undefined) expect(actual.actor === entry.actor, `decision ${index} names the expected actor`).toBe(true);
    if (entry.reason !== undefined) expect(actual.reason === entry.reason, `decision ${index} has the expected reason`).toBe(true);
  }
  return detail.reviews;
}

/**
 * Asserts a checked staff detail is a rejected Order: status `CANCELLED`, review `REJECTED`, and the lines, totals and
 * delivery of `before` (the detail read before the rejection) unchanged. Pure.
 */
export function expectRejectedOrder(detail: StaffOrderDetail, before?: StaffOrderDetail): void {
  expect(detail.status, 'a rejected Order is Cancelled').toBe('CANCELLED');
  expect(detail.review, 'review is REJECTED').toBe('REJECTED');
  expect(detail.reviews.at(-1)?.decision, 'the rejection is the last decision').toBe('REJECTED');
  if (before !== undefined) {
    expect(detail.lines, 'the lines are unchanged').toEqual(before.lines);
    expect(detail.summary, 'the totals are unchanged').toEqual(before.summary);
    expect(JSON.stringify(detail.delivery) === JSON.stringify(before.delivery), 'the delivery snapshot is unchanged')
      .toBe(true);
    expect(detail.payment, 'payment is untouched').toEqual(before.payment);
  }
}

function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)]);
}

/**
 * A Customer or guest answer text holds no review key at any depth and none of `forbiddenReviewText(reasons)`
 * (case-insensitive). Messages never print the text or a reason. Pure.
 */
export function expectNoReviewLeak(text: string, reasons: string[], what: string): void {
  const parsed = JSON.parse(text) as unknown;
  expect(keysDeep(parsed).filter((key) => forbiddenReviewKeys.includes(key)), `${what}: no review or internal key`)
    .toEqual([]);
  const lower = text.toLowerCase();
  expect(forbiddenReviewText(reasons).some((value) => lower.includes(value.toLowerCase())),
    `${what}: no reason and no "not approved"`).toBe(false);
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/** The review commands and the Review queue over `session`; each returns the raw response. */
export function reviewApi(session: ApiSession) {
  const json = { 'Content-Type': 'application/json' };
  return {
    approve: (orderId: string, version: number) => session.call('POST', reviewRoutes.approve(orderId), {
      data: JSON.stringify({ version }), headers: json,
    }),
    reject: (orderId: string, version: number, reason: string) => session.call('POST', reviewRoutes.reject(orderId), {
      data: JSON.stringify({ version, reason }), headers: json,
    }),
    queue: (page = 0) => session.call('GET', reviewRoutes.queue(page)),
    raw: (method: 'GET' | 'POST', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
  };
}

// ───────────────────────────────────────────── Fixtures ─────────────────────────────────────────────

export type ReviewProducts = { categoryId: string; flagged: Product; plain: Product };
export type OrderKind = 'flagged' | 'mixed' | 'plain';

/**
 * A fresh Category with flagged Product F (`requireValidation: true`) and plain Product P, both active and priced under
 * 100 so no message adds a thousands separator.
 */
export async function seedReviewProducts(admin: ApiActor, label: string, prices = { flagged: '26.00', plain: '19.00' }):
  Promise<ReviewProducts> {
  const category = await createCategory(admin, `${label} ${token()}`);
  const flagged = await seedCartProduct(admin, category.id, `${word()} flagged`, prices.flagged, null,
    { requireValidation: true });
  const plain = await seedCartProduct(admin, category.id, `${word()} plain`, prices.plain, null,
    { requireValidation: false });
  return { categoryId: category.id, flagged, plain };
}

/** The placement lines of a fixture Order: F only, F and P, or P only. Pure. */
export function reviewLines(kind: OrderKind, products: Pick<ReviewProducts, 'flagged' | 'plain'>, quantity = 1):
  QuoteRequestLine[] {
  const f = { productId: products.flagged.id, quantity };
  const p = { productId: products.plain.id, quantity };
  return kind === 'flagged' ? [f] : kind === 'mixed' ? [f, p] : [p];
}

/** A placed fixture Order: its Tracking Number, id and the placement answer's `placedAt` (never printed). */
export type FixtureOrder = { trackingNumber: string; orderId: string; placedAt: string };

/** An account Order of `kind` for `customer` through the real API. */
export async function accountReviewOrder(http: APIRequestContext, customer: Customer, kind: OrderKind,
  products: ReviewProducts, recipient: Recipient = syntheticRecipient()): Promise<FixtureOrder> {
  const placed = await placeAccountOrderThroughApi(http, customer, reviewLines(kind, products), recipient);
  return {
    trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber),
    placedAt: placed.order.placedAt,
  };
}

/** `accountReviewOrder` with F only. */
export function flaggedOrder(http: APIRequestContext, customer: Customer, products: ReviewProducts,
  recipient?: Recipient): Promise<FixtureOrder> {
  return accountReviewOrder(http, customer, 'flagged', products, recipient);
}

/** `accountReviewOrder` with F and P. */
export function mixedOrder(http: APIRequestContext, customer: Customer, products: ReviewProducts,
  recipient?: Recipient): Promise<FixtureOrder> {
  return accountReviewOrder(http, customer, 'mixed', products, recipient);
}

/** `accountReviewOrder` with P only. */
export function plainOrder(http: APIRequestContext, customer: Customer, products: ReviewProducts,
  recipient?: Recipient): Promise<FixtureOrder> {
  return accountReviewOrder(http, customer, 'plain', products, recipient);
}

/** A guest Order of `kind` through the real API; the password stays in test memory and is never printed. */
export async function guestReviewOrder(playwright: { request: APIRequest }, kind: OrderKind, products: ReviewProducts,
  recipient: Recipient = syntheticRecipient()): Promise<FixtureOrder & { password: string }> {
  const placed = await placeGuestOrderThroughApi(playwright, reviewLines(kind, products), recipient);
  return { ...placed, orderId: orderIdOf(placed.trackingNumber) };
}

// ───────────────────────────────────────────── SQL readers ─────────────────────────────────────────────

export type ReviewRow = {
  decision: ReviewDecision; contentsRevision: number; orderVersion: number; actor: string | null; occurredAt: string;
  reasonLength: number | null; hasRequestId: boolean;
};

/**
 * The `order_reviews` rows of the Order with `trackingNumber`, oldest first. The reason is read as its length only, so
 * no reason reaches a test report.
 */
export function reviewRows(trackingNumber: string): ReviewRow[] {
  const schema = checkedTarget('reviewRows');
  const order = orderIdSql(schema, checkedTrackingNumber('reviewRows', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('decision', r.decision,`
    + ` 'contentsRevision', r.contents_revision, 'orderVersion', r.order_version, 'actor', u.username,`
    + ` 'occurredAt', r.occurred_at, 'reasonLength', char_length(r.reason), 'hasRequestId', r.request_id IS NOT NULL)`
    + ` ORDER BY r.occurred_at, r.order_version), '[]'::json)`
    + ` FROM ${schema}.order_reviews r LEFT JOIN ${schema}.users u ON u.id = r.actor_user_id WHERE r.order_id = ${order};`);
  return JSON.parse(rows) as ReviewRow[];
}

/** The Order's `orders.contents_revision` (implementation D3). */
export function contentsRevision(trackingNumber: string): number {
  const schema = checkedTarget('contentsRevision');
  const value = psql(`SELECT contents_revision FROM ${schema}.orders`
    + ` WHERE tracking_number = '${checkedTrackingNumber('contentsRevision', trackingNumber)}';`);
  if (!/^[0-9]+$/.test(value)) throw new Error('contentsRevision found no Order');
  return Number(value);
}

/**
 * Ticket 39's stand-in (e2e plan §4, P2): sets `contents_revision` to `revision` and bumps `version`, changing no line.
 * Returns the new `version`.
 */
export function setContentsRevision(trackingNumber: string, revision: number): number {
  if (!Number.isInteger(revision) || revision < 1) throw new Error('setContentsRevision needs a revision from 1');
  const schema = checkedTarget('setContentsRevision');
  const value = psql(`UPDATE ${schema}.orders SET contents_revision = ${revision}, version = version + 1`
    + ` WHERE tracking_number = '${checkedTrackingNumber('setContentsRevision', trackingNumber)}' RETURNING version;`);
  if (!/^[0-9]+$/.test(value)) throw new Error('setContentsRevision found no Order');
  return Number(value);
}

export type MoneyFingerprint = { accepted: AcceptedOrder; moneyTables: Record<string, number> };

/**
 * The money an Order holds (e2e plan §4, R1): its accepted snapshot (lines, prices, totals, delivery fee, payment
 * method) and the row counts of every table whose name holds `refund`, `collection` or `payment`. Compare before and
 * after: a new money table or row shows as a difference.
 */
export function moneyFingerprint(trackingNumber: string): MoneyFingerprint {
  checkedTrackingNumber('moneyFingerprint', trackingNumber);
  const schema = checkedTarget('moneyFingerprint');
  const tables = psql(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${schema}'`
    + " AND table_type = 'BASE TABLE' AND table_name ~ '(refund|collection|payment)' ORDER BY table_name;")
    .split(/\r?\n/).filter((name) => name !== '');
  if (!tables.every((table) => /^[a-z_][a-z0-9_]*$/.test(table))) throw new Error('Unexpected table name');
  const moneyTables: Record<string, number> = tables.length === 0 ? {} : JSON.parse(psql(`SELECT json_object_agg(t, n)`
    + ` FROM (${tables.map((table) => `SELECT '${table}' AS t, (SELECT count(*) FROM ${schema}.${table}) AS n`)
      .join(' UNION ALL ')}) counts;`)) as Record<string, number>;
  const [accepted] = acceptedSnapshot([trackingNumber]);
  if (accepted === undefined) throw new Error('moneyFingerprint found no Order');
  return { accepted, moneyTables };
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const approvePath = /^\/api\/staff\/orders\/[^/]+\/approve$/;
const rejectPath = /^\/api\/staff\/orders\/[^/]+\/reject$/;

/** `POST /api/staff/orders/{orderId}/approve` on the API origin. */
export const isApproveRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && approvePath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/reject` on the API origin. */
export const isRejectRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && rejectPath.test(url.pathname);
/** `GET /api/staff/orders?review=PENDING…` (the Review tab) on the API origin. */
export const isReviewQueueRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === staffOrderRoutes.queue && url.searchParams.get('review') === 'PENDING';

const responseWait = { timeout: 30_000 };

function answeredWhere(page: Page, matches: RequestMatch): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && matches(new URL(response.url()), response.request().method()), responseWait);
}

/** The next answered (not `401`) approve response of the page; start it before the action. */
export function approveResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isApproveRequest);
}

/** The next answered (not `401`) reject response of the page; start it before the action. */
export function rejectResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRejectRequest);
}

/**
 * Counts the page's review commands by route: every request sent, and the outcomes that are not a `401` the session
 * client resends (a non-`401` answer or a network failure).
 */
export function countReviewCommands(page: Page) {
  const sent: string[] = [];
  const outcomes: string[] = [];
  const isCommand = (url: URL, method: string) => isApproveRequest(url, method) || isRejectRequest(url, method);
  page.on('request', (request) => {
    if (isCommand(new URL(request.url()), request.method())) sent.push(new URL(request.url()).pathname);
  });
  page.on('requestfailed', (request) => {
    if (isCommand(new URL(request.url()), request.method())) outcomes.push(new URL(request.url()).pathname);
  });
  page.on('requestfinished', (request) => {
    if (!isCommand(new URL(request.url()), request.method())) return;
    void request.response().then((response) => {
      if (response?.status() !== 401) outcomes.push(new URL(request.url()).pathname);
    });
  });
  return {
    /** Requests sent to `path` (a review route). */
    sent: (path: string) => sent.filter((entry) => entry === path).length,
    /** Every review request sent. */
    all: () => sent.length,
    outcomes: (path: string) => outcomes.filter((entry) => entry === path).length,
  };
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/**
 * The Manual review card, its two dialogs, outcomes and History lines on `/staff/orders/{orderId}` (implementation plan
 * §7.2). Chips, **Confirm order**, the disclosures and the not-found view are `staffDetailUi`'s, which this extends.
 */
export function reviewUi(page: Page) {
  const detail = staffDetailUi(page);
  const main = detail.main;
  const pageButton = (name: string) => main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${name}"]`);
  const approveDialog = page.getByRole('dialog').filter({ hasText: manualReviewCopy.approveTitle });
  const rejectDialog = page.getByRole('dialog').filter({ hasText: manualReviewCopy.rejectTitle });
  return {
    ...detail,
    card: main.locator('section, article, .card').filter({
      has: page.getByRole('heading', { name: manualReviewCopy.card, exact: true }),
    }),
    cardHeading: main.getByRole('heading', { name: manualReviewCopy.card, exact: true }),
    cardText: main.getByText(manualReviewCopy.cardText, { exact: true }),
    /** The page's **Approve** (never the dialog's). */
    approve: pageButton(manualReviewCopy.approve),
    /** The page's **Reject order** (never the dialog's). */
    reject: pageButton(manualReviewCopy.reject),
    approveDialog,
    approveHeading: approveDialog.getByRole('heading', { name: manualReviewCopy.approveTitle, exact: true }),
    dialogApprove: approveDialog.getByRole('button', { name: manualReviewCopy.approve, exact: true }),
    keepReviewing: approveDialog.getByRole('button', { name: manualReviewCopy.keepReviewing, exact: true }),
    rejectDialog,
    rejectHeading: rejectDialog.getByRole('heading', { name: manualReviewCopy.rejectTitle, exact: true }),
    reason: rejectDialog.getByLabel(manualReviewCopy.reasonLabel, { exact: true }),
    counter: rejectDialog.getByText(/^\d+\/500$/),
    reasonError: rejectDialog.getByRole('alert'),
    dialogReject: rejectDialog.getByRole('button', { name: manualReviewCopy.reject, exact: true }),
    keepOrder: rejectDialog.getByRole('button', { name: manualReviewCopy.keepOrder, exact: true }),
    approvedStatus: main.getByRole('status').filter({ hasText: manualReviewCopy.approved }),
    rejectedStatus: main.getByRole('status').filter({ hasText: manualReviewCopy.rejected }),
    reviewWentThrough: main.getByRole('alert').filter({ hasText: manualReviewCopy.wentThrough }),
    fileInputs: page.locator('input[type="file"]'),
  };
}
export type ReviewUi = ReturnType<typeof reviewUi>;

/**
 * Approves through the page: presses **Approve**, checks the dialog, presses the dialog's **Approve** and returns the
 * approve answer (not checked, so a `409` can be asserted).
 */
export async function approveInPage(page: Page): Promise<Response> {
  const ui = reviewUi(page);
  await ui.approve.click();
  await expect(ui.approveHeading).toBeVisible();
  const answered = approveResponseWhere(page);
  await ui.dialogApprove.click();
  return answered;
}

/**
 * Rejects through the page: presses **Reject order**, types `reason`, presses the dialog's **Reject order** and returns
 * the reject answer (not checked).
 */
export async function rejectInPage(page: Page, reason: string): Promise<Response> {
  const ui = reviewUi(page);
  await ui.reject.click();
  await expect(ui.rejectHeading).toBeVisible();
  await ui.reason.fill(reason);
  const answered = rejectResponseWhere(page);
  await ui.dialogReject.click();
  return answered;
}

/** The History line of a recorded decision or status change, as implementation plan §7.2 words it. Pure. */
export function historyLine(kind: 'APPROVED' | 'REJECTED' | 'CANCELLED', time: string, username: string): string {
  return kind === 'APPROVED' ? staffOrdersCopy.approvedEntry(time, username)
    : kind === 'REJECTED' ? staffOrdersCopy.rejectedEntry(time, username) : staffOrdersCopy.cancelledEntry(time, username);
}
