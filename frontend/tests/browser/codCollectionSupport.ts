import { randomBytes } from 'node:crypto';
import { expect, type APIResponse, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import {
  answeredWhere, countDispatchCommands, dispatchCopy, type DeliveryActor,
} from './dispatchSupport';
import { deliveredOrder, type OutcomeOrder } from './deliveryOutcomeSupport';
import type { FixtureOrder } from './manualReviewSupport';
import {
  checkedTrackingNumber, expectPayment, expectStaffDetailResponse, expectStaffError, expectStaffJson, isStaffDetailRequest,
  leadingText, minorUnits, orderIdSql, orderVersion, staffDetailUi, staffOrderRoutes, staffOrdersApi, staffOrdersCopy,
  storedOrderOf, type PaymentExpectation, type PaymentState, type StaffOrderDetail,
} from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 42 (Record actual cash-on-delivery collections separately from delivery) helpers for the browser specs (e2e
 * plan §5, §12): the two collection routes and their copy (implementation plan C1-C10, §8.1), request bodies, an API
 * client, the Moderator-side order builder `collectedOrder`, SQL readers of `cod_collections` by Tracking Number, the
 * Dhaka clock formatter, request matchers and the page objects of the Payment disclosure, the record and void
 * dialogs and the Cash to record tab. Ticket 34's `expectPayment` (the detail's `payment`) lives in
 * `staffOrdersSupport.ts`, which `expectStaffOrderDetail` calls, and is re-exported here; Tickets 40's and 41's helpers
 * are reused, none copied.
 *
 * Written test-first on 2026-12-10, before the feature: every check follows the implementation plan's contract.
 *
 * Privacy: assertion and error messages name the step or the key, never an amount, note, reason or Tracking Number.
 */

export { expectPayment, minorUnits };
export type { PaymentExpectation, PaymentState };

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The two collection routes of implementation plan C1 and C2; every path carries the Order UUID. */
export const collectionRoutes = {
  record: (orderId: string) => `/api/staff/orders/${orderId}/collection`,
  void: (orderId: string) => `/api/staff/orders/${orderId}/collection/void`,
} as const;

/** The English strings of implementation plan §8.1 as the specs read them. */
export const collectionCopy = {
  // header and Payment disclosure
  record: 'Record cash collected',
  chipNotCollected: staffOrdersCopy.paymentState,
  chipCollected: staffOrdersCopy.paymentStateCollected,
  orderTotal: 'Order total',
  collected: 'Collected',
  more: 'More than the order total',
  less: 'Less than the order total',
  earlierRecords: 'Earlier records',
  voidCollection: 'Void collection',
  /** The active entry's first line: `৳316.00 received {collectedAt} · recorded by {actor} on {recordedAt}`. */
  entry: (amount: string, collectedAt: string, actor: string, recordedAt: string) =>
    `${taka(amount)} received ${collectedAt} · recorded by ${actor} on ${recordedAt}`,
  /** One voided entry inside "Earlier records". */
  voidedEntry: (voidedAt: string, voidedBy: string, reason: string) => `Voided ${voidedAt} by ${voidedBy}: “${reason}”`,
  // record dialog
  recordTitle: 'Record cash collected',
  recordBody: (trackingNumber: string) => `Enter the cash the store actually received for ${trackingNumber}. `
    + 'This does not change the delivery status.',
  amountLabel: 'Cash received (৳)',
  receivedAtLabel: 'Received at',
  timeHint: 'Bangladesh time',
  noteOptional: 'Note (optional)',
  noteRequired: 'Note (required)',
  /** The hint under an amount that differs; `difference` is the positive money string (`16.00`). */
  hint: (difference: string, direction: 'more' | 'less') =>
    `This is ${taka(difference)} ${direction} than the order total. Explain the difference in the note.`,
  back: 'Back',
  submit: 'Record collection',
  amountError: 'Enter an amount such as 316 or 316.50.',
  futureError: 'The time can\'t be in the future.',
  beforePickupError: 'The time can\'t be before the parcel left the store.',
  noteError: 'Add a note explaining the difference.',
  badRequest: 'Check the amount, time and note and try again.',
  recorded: 'Cash collection recorded.',
  // void dialog
  voidTitle: 'Void this collection?',
  voidBody: 'Use this only to correct a mistake. The record stays in the payment history and no longer counts.',
  reasonLabel: 'Reason',
  voided: 'Collection voided.',
  // queue
  tab: staffOrdersCopy.tabs.CASH_TO_RECORD,
  caption: staffOrdersCopy.caption.CASH_TO_RECORD,
  empty: staffOrdersCopy.empty.CASH_TO_RECORD,
  /** The one entry Ticket 41's reload rule reuses for "went through" (`dispatch.wentThrough`). */
  wentThrough: dispatchCopy.wentThrough,
  stale: staffOrdersCopy.stale,
} as const;

/** The queue tab order of §8.1: Placed, Review, Confirmed, Ready, Failed delivery, Cash to record, All. */
export const queueTabOrder = [
  staffOrdersCopy.tabs.PLACED, staffOrdersCopy.tabs.REVIEW, staffOrdersCopy.tabs.CONFIRMED,
  staffOrdersCopy.tabs.READY_FOR_DELIVERY, staffOrdersCopy.tabs.FAILED_DELIVERY, staffOrdersCopy.tabs.CASH_TO_RECORD,
  staffOrdersCopy.tabs.ALL,
] as const;

/** A request body of C1: exactly `{version, amount, collectedAt, note}`, the note `null` when none. */
export type RecordBody = { version: number; amount: string; collectedAt: string; note: string | null };
/** A request body of C2: exactly `{version, reason}`. */
export type VoidBody = { version: number; reason: string };

/** The record body with all four keys, `note` `null` unless given. */
export function recordBody(fields: { version: number; amount: string; collectedAt: string; note?: string | null }): RecordBody {
  return { version: fields.version, amount: fields.amount, collectedAt: fields.collectedAt, note: fields.note ?? null };
}

/** The void body with both keys. */
export function voidBody(fields: { version: number; reason: string }): VoidBody {
  return { version: fields.version, reason: fields.reason };
}

const amountPattern = /^(0|[1-9][0-9]{0,10})(\.[0-9]{1,2})?$/;
const clientInstantPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/;

/**
 * Asserts a browser record request's body (the text a `Request` carries): exactly the keys `version`, `amount`,
 * `collectedAt` and `note`; a version that is a non-negative integer; an amount string of C1's pattern; `collectedAt`
 * a whole-minute UTC instant with `Z` (the client sends `YYYY-MM-DDTHH:mm:00Z`, plan §3); `note` `null` or a string.
 * Returns the body. Pure.
 */
export function expectRecordRequestBody(text: string | null): RecordBody {
  expect(text !== null, 'the record request has a body').toBe(true);
  const body = JSON.parse(text!) as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'record body keys').toEqual(['amount', 'collectedAt', 'note', 'version']);
  expect(Number.isInteger(body.version) && (body.version as number) >= 0, 'version is an integer').toBe(true);
  expect(typeof body.amount === 'string' && amountPattern.test(body.amount) && minorUnitsOf(body.amount) > 0n,
    'amount is a positive decimal string').toBe(true);
  expect(typeof body.collectedAt === 'string' && clientInstantPattern.test(body.collectedAt), 'collectedAt is a whole-minute UTC instant')
    .toBe(true);
  expect(body.note === null || typeof body.note === 'string', 'note is null or text').toBe(true);
  return body as RecordBody;
}

/** Asserts a browser void request's body: exactly `version` (a non-negative integer) and a non-empty `reason`. Pure. */
export function expectVoidRequestBody(text: string | null): VoidBody {
  expect(text !== null, 'the void request has a body').toBe(true);
  const body = JSON.parse(text!) as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'void body keys').toEqual(['reason', 'version']);
  expect(Number.isInteger(body.version) && (body.version as number) >= 0, 'version is an integer').toBe(true);
  expect(typeof body.reason === 'string' && body.reason.trim() !== '', 'reason is text').toBe(true);
  return body as VoidBody;
}

/** An amount such as `316`, `316.5` or `316.50` as whole minor units (cents). */
function minorUnitsOf(amount: string): bigint {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

// ───────────────────────────────────────────── Money and the Dhaka clock ─────────────────────────────────────────────

/** Whole minor units as a canonical money string (`31650n` is `316.50`). */
export function moneyOf(units: bigint): string {
  expect(units >= 0n, 'money is not negative').toBe(true);
  return `${units / 100n}.${String(units % 100n).padStart(2, '0')}`;
}

/** `left + right` for canonical money strings. */
export function moneySum(left: string, right: string): string {
  return moneyOf(minorUnits(left) + minorUnits(right));
}

/** `left - right` for canonical money strings; the result must not be negative. */
export function moneyDifference(left: string, right: string): string {
  return moneyOf(minorUnits(left) - minorUnits(right));
}

/** `amount × factor` for a canonical money string and a whole factor. */
export function moneyTimes(amount: string, factor: number): string {
  return moneyOf(minorUnits(amount) * BigInt(factor));
}

const dhakaOffsetMs = 6 * 60 * 60 * 1000;

/**
 * `instant` (an ISO string, a `Date` or epoch milliseconds) as a `datetime-local` value in Asia/Dhaka (+06:00, no
 * daylight saving): `YYYY-MM-DDTHH:mm`. Independent of the test machine's zone. Pure.
 */
export function dhakaInput(instant: string | number | Date): string {
  const ms = new Date(instant).getTime();
  if (Number.isNaN(ms)) throw new Error('dhakaInput needs a valid instant');
  return new Date(ms + dhakaOffsetMs).toISOString().slice(0, 16);
}

/** The UTC `YYYY-MM-DDTHH:mm:00Z` the client sends for the `datetime-local` value `local` read as Dhaka time. Pure. */
export function collectedAtOf(local: string): string {
  expect(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local), 'a datetime-local value').toBe(true);
  return new Date(Date.parse(`${local}:00Z`) - dhakaOffsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** `instant` floored to its minute as `YYYY-MM-DDTHH:mm:00Z` (the clock rules of plan §3). Pure. */
export function minuteFloor(instant: string | number | Date): string {
  const ms = new Date(instant).getTime();
  if (Number.isNaN(ms)) throw new Error('minuteFloor needs a valid instant');
  return new Date(ms - (((ms % 60_000) + 60_000) % 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** `instant` shifted by `minutes`, as a whole-second UTC instant. Pure. */
export function shiftMinutes(instant: string | number | Date, minutes: number): string {
  return new Date(new Date(instant).getTime() + minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** A synthetic collection note with a random suffix, so one test's note never matches another's. */
export function syntheticCollectionNote(): string {
  return `Synthetic: customer gave a different amount ${randomBytes(3).toString('hex')}`;
}

/** A synthetic void reason with a random suffix. */
export function syntheticVoidReason(): string {
  return `Synthetic: entered by mistake ${randomBytes(3).toString('hex')}`;
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/**
 * The collection routes over `session`; each returns the raw response. `record` and `void` send `body` as JSON exactly
 * as given (a spec builds the body it wants, including a malformed one); `raw` sends any method, path, body and headers
 * (a wrong content type, no Bearer with `token` null); `due` reads the Cash to record tab's page.
 */
export function collectionApi(session: ApiSession) {
  const json = { 'Content-Type': 'application/json' };
  const post = (path: string, body: unknown) => session.call('POST', path, { data: JSON.stringify(body), headers: json });
  return {
    record: (orderId: string, body: unknown) => post(collectionRoutes.record(orderId), body),
    void: (orderId: string, body: unknown) => post(collectionRoutes.void(orderId), body),
    raw: (method: 'GET' | 'POST', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
    due: (page = 0) => session.call('GET', `${staffOrderRoutes.queue}?collection=DUE&page=${page}`),
  };
}
export type CollectionApi = ReturnType<typeof collectionApi>;

/** The `payment` expectation after one active entry: collected `amount`, excess over `payable`, the entry counts. */
export function collectedExpectation(payable: string, amount: string, options: {
  entries?: number; voided?: number; actor?: string; note?: string | null; collectedAt?: string;
  /** Ticket 35: also expect the refund keys of the staff `payment` (`refundSupport.refundCheck`). */
  refund?: PaymentExpectation['refund'];
} = {}): PaymentExpectation {
  const over = minorUnits(amount) - minorUnits(payable);
  return {
    state: 'COLLECTED', collected: amount, excess: moneyOf(over > 0n ? over : 0n),
    entries: options.entries ?? 1, voided: options.voided ?? 0,
    active: { amount, actor: options.actor, note: options.note, collectedAt: options.collectedAt },
    ...(options.refund ? { refund: options.refund } : {}),
  };
}

/** A collected fixture Order: the Delivered Order plus what was recorded. */
export type CollectedOrder = OutcomeOrder & { amount: string; collectedAt: string; note: string | null };

/**
 * `deliveredOrder` plus `staff`'s collection through the API (C1). The amount defaults to the Order total and
 * `collectedAt` to the Delivered minute (the client's value); an amount that differs from the total must come with a `note` (OD5), checked
 * before anything is sent. Asserts the end state as a positive control: the answer is the staff detail with `COLLECTED`,
 * the active entry by `staff` and the version `orderVersion` holds.
 */
export async function collectedOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: {
    amount?: string; collectedAt?: string; note?: string | null; approve?: boolean; actor?: string;
    /** Ticket 35: the refund keys the record's answer must carry (`refundSupport.refundCheck`). */
    refund?: PaymentExpectation['refund'];
  } = {}): Promise<CollectedOrder> {
  const delivered = await deliveredOrder(staff, order, assignee, { approve: options.approve });
  const api = staffOrdersApi(staff);
  const stored = storedOrderOf(order.trackingNumber);
  const opened = await expectStaffDetailResponse(await api.detail(order.orderId), stored,
    { id: order.orderId, version: orderVersion(order.trackingNumber), ...(options.approve ? { review: 'APPROVED' as const } : {}) });
  const payable = opened.summary.total;
  const amount = options.amount ?? payable;
  const note = options.note ?? null;
  expect(amount === payable || (note !== null && note.trim() !== ''), 'an amount that differs from the total carries a note')
    .toBe(true);
  const collectedAt = options.collectedAt ?? minuteFloor(deliveredAt(order.trackingNumber));
  const answer = await collectionApi(staff).record(order.orderId,
    recordBody({ version: opened.version, amount, collectedAt, note }));
  const detail = await expectStaffDetailResponse(answer, stored, {
    id: order.orderId, version: orderVersion(order.trackingNumber), ...(options.approve ? { review: 'APPROVED' as const } : {}),
    payment: collectedExpectation(payable, amount, { actor: options.actor, note, refund: options.refund }),
  });
  expect(detail.status, 'positive control: the Order stays Delivered').toBe('DELIVERED');
  return { ...delivered, version: detail.version, amount, collectedAt, note };
}

/** A `200` record or void answer: the staff detail, with the bounded envelope checked by `expectStaffJson`. */
export async function expectCollectionAnswer(response: APIResponse | Response, order: FixtureOrder,
  payment: PaymentExpectation, revised?: { revisions: number; quantities: number[] }): Promise<StaffOrderDetail> {
  return expectStaffDetailResponse(response, storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), payment, ...(revised ? { revised } : {}) });
}

/** The bounded answers of a refused or accepted staff command, re-exported for the collection specs. */
export { expectStaffError, expectStaffJson };

// ───────────────────────────────────────────── SQL readers ─────────────────────────────────────────────

/** `column` as a UTC ISO instant with microseconds and `Z`, as SQL text. */
function instantSql(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export type CollectionRow = {
  amount: string; collectedAt: string; recordedAt: string; actor: string | null; hasRequestId: boolean;
  orderVersion: number; hasNote: boolean; voided: boolean; voidedBy: string | null; hasVoidReason: boolean;
  voidOrderVersion: number | null;
};

/**
 * Every `cod_collections` row of the Order with `trackingNumber`, oldest first: amount (text), `collected_at` and
 * `recorded_at` as UTC instants, the actor's username, whether a request id and a note are stored, the Order version it
 * was recorded at, and the void (flag, voider's username, whether a reason is stored, the version it was voided at).
 * No note or reason text is read, so a failure never prints one.
 */
export function collectionRows(trackingNumber: string): CollectionRow[] {
  const schema = checkedTarget('collectionRows');
  const order = orderIdSql(schema, checkedTrackingNumber('collectionRows', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('amount', c.amount::text,`
    + ` 'collectedAt', ${instantSql('c.collected_at')}, 'recordedAt', ${instantSql('c.recorded_at')},`
    + ` 'actor', a.username, 'hasRequestId', c.request_id IS NOT NULL, 'orderVersion', c.order_version,`
    + ` 'hasNote', c.note IS NOT NULL, 'voided', c.voided_at IS NOT NULL, 'voidedBy', v.username,`
    + ` 'hasVoidReason', c.void_reason IS NOT NULL, 'voidOrderVersion', c.void_order_version)`
    + ` ORDER BY c.recorded_at, c.order_version), '[]'::json) FROM ${schema}.cod_collections c`
    + ` LEFT JOIN ${schema}.users a ON a.id = c.actor_user_id LEFT JOIN ${schema}.users v ON v.id = c.voided_by_user_id`
    + ` WHERE c.order_id = ${order};`);
  if (!rows) throw new Error('collectionRows returned no database projection');
  return JSON.parse(rows) as CollectionRow[];
}

export type CollectionTotal = { rows: number; sum: string };

/**
 * The count and the sum of the active (not voided) collections in this run's schema, or of one Order's when
 * `trackingNumber` is given. Compare before and after a step: a record adds one row and its amount, a void takes them away.
 */
export function collectionTotal(trackingNumber?: string): CollectionTotal {
  const schema = checkedTarget('collectionTotal');
  const where = trackingNumber === undefined ? ''
    : ` AND c.order_id = ${orderIdSql(schema, checkedTrackingNumber('collectionTotal', trackingNumber))}`;
  const row = psql(`SELECT json_build_object('rows', count(*), 'sum', coalesce(sum(c.amount), 0)::text)`
    + ` FROM ${schema}.cod_collections c WHERE c.voided_at IS NULL${where};`);
  if (!row) throw new Error('collectionTotal returned no database projection');
  const parsed = JSON.parse(row) as { rows: number; sum: string };
  return { rows: parsed.rows, sum: /^\d+$/.test(parsed.sum) ? `${parsed.sum}.00` : parsed.sum };
}

function singleInstant(helper: string, sql: (schema: string, order: string) => string, trackingNumber: string): string {
  const schema = checkedTarget(helper);
  const value = psql(sql(schema, orderIdSql(schema, checkedTrackingNumber(helper, trackingNumber))));
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value)) throw new Error(`${helper} found no instant`);
  return value;
}

/** `orders.dispatched_at` (the first pickup) of the Order with `trackingNumber`, as a UTC instant. */
export function dispatchedAt(trackingNumber: string): string {
  return singleInstant('dispatchedAt', (schema, order) => `SELECT ${instantSql('o.dispatched_at')}`
    + ` FROM ${schema}.orders o WHERE o.id = ${order};`, trackingNumber);
}

/** The time of the Order's `DELIVERED` status change, as a UTC instant (the Delivered minute is its floor). */
export function deliveredAt(trackingNumber: string): string {
  return singleInstant('deliveredAt', (schema, order) => `SELECT ${instantSql('c.occurred_at')}`
    + ` FROM ${schema}.order_status_changes c WHERE c.order_id = ${order} AND c.to_status = 'DELIVERED'`
    + ' ORDER BY c.order_version DESC LIMIT 1;', trackingNumber);
}

/**
 * Opens (or, with `reload`, reloads) the staff detail of `order` after the network is idle, with its answer awaited
 * around the navigation; returns the detail checked against the stored Order, the version `orderVersion` holds and
 * `payment` (default: nothing collected). `openDispatchDetail` expects nothing collected, so a spec that shows a
 * collection opens its page with this.
 */
export async function openCollectionDetail(page: Page, order: { orderId: string; trackingNumber: string },
  payment?: PaymentExpectation, options: { reload?: boolean } = {}): Promise<StaffOrderDetail> {
  await page.waitForLoadState('networkidle');
  const answered = answeredWhere(page, isStaffDetailRequest);
  if (options.reload) await page.reload();
  else await page.goto(`/staff/orders/${order.orderId}`);
  return expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber), {
    id: order.orderId, version: orderVersion(order.trackingNumber), ...(payment === undefined ? {} : { payment }),
  });
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const collectionPath = /^\/api\/staff\/orders\/[^/]+\/collection$/;
const voidPath = /^\/api\/staff\/orders\/[^/]+\/collection\/void$/;

/** `POST /api/staff/orders/{orderId}/collection` on the API origin. */
export const isCollectionRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && collectionPath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/collection/void` on the API origin. */
export const isVoidRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && voidPath.test(url.pathname);
/** Either collection command. */
export const isCollectionCommand: RequestMatch = (url, method) => isCollectionRequest(url, method) || isVoidRequest(url, method);

/** The next answered (not `401`) record response of the page; start it before the action. */
export function collectionResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isCollectionRequest);
}
/** The next answered (not `401`) void response of the page; start it before the action. */
export function voidResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isVoidRequest);
}

/** Counts the page's collection commands by kind (`record`, `void`) and the dispatch commands Ticket 40 and 41 count. */
export function countCollectionCommands(page: Page) {
  return countDispatchCommands(page, [['record', isCollectionRequest], ['void', isVoidRequest]]);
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

/** What a spec types into the record dialog; a field left out keeps its prefilled value. */
export type RecordInput = { amount?: string; receivedAt?: string; note?: string };

/**
 * The Ticket 42 parts of `/staff/orders/{orderId}` (implementation plan §8.1): the header **Record cash collected**,
 * the Payment disclosure with its chip, rows, entry lines and "Earlier records", **Void collection**, the record and
 * void dialogs with their inline errors and the notices. Chips, other disclosures and the stale alert are
 * `staffDetailUi`'s, which this extends. `record` and `void` fill the dialog, press its button and return the command
 * answer (not checked, so a refusal can be asserted); after a `409` they also wait for the reload that follows.
 */
export function collectionUi(page: Page) {
  const detail = staffDetailUi(page);
  const main = detail.main;
  const payment = detail.payment;
  const pageButton = (name: string) => main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${name}"]`);
  const dialogTitled = (title: string) => page.getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: textPattern(title, true) }) });
  const recordDialog = dialogTitled(collectionCopy.recordTitle);
  const voidDialog = dialogTitled(collectionCopy.voidTitle);
  const polite = main.locator('[role="status"], [aria-live="polite"]');
  const earlier = payment.locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: leadingText(collectionCopy.earlierRecords) }) });
  const row = (label: string, amount: string) => new RegExp(`${escapeRegExp(label)}\\s*${escapeRegExp(taka(amount))}`);

  /** Starts the wait for the detail reload a `409` causes, so a refusal never races it. */
  const afterAnswer = async (answer: Promise<Response>, reloaded: Promise<Response>): Promise<Response> => {
    reloaded.catch(() => undefined);
    const response = await answer;
    if (response.status() === 409) await reloaded;
    return response;
  };

  const ui = {
    ...detail,
    payment,
    /** The state chip in the Payment summary: "COD · not collected" or "COD · collected". */
    chip: (state: PaymentState = 'NOT_COLLECTED') => detail.paymentChip(state),
    /** The page's **Record cash collected** (never the dialog's title). */
    recordButton: pageButton(collectionCopy.record),
    /** The page's **Void collection** (never the dialog's button). */
    voidButton: pageButton(collectionCopy.voidCollection),
    /** Any Ticket 42 control on the page outside a dialog. */
    collectionControls: main.locator('xpath=.//button[not(ancestor::dialog)]')
      .filter({ hasText: /^\s*(Record cash collected|Void collection)\s*$/ }),
    openPayment: () => detail.open(payment),
    /** Row `label` followed by the money `amount` somewhere in the Payment text. */
    row,
    expectRow: (label: string, amount: string) => expect(payment).toContainText(row(label, amount)),
    expectNoRow: (label: string) => expect(payment).not.toContainText(label),
    /** The active entry's line; `collectedAt` and `recordedAt` are `formatDateTime` texts. */
    entryLine: (amount: string, collectedAt: string, actor: string, recordedAt: string) =>
      payment.getByText(collectionCopy.entry(amount, collectedAt, actor, recordedAt)),
    /** Any entry line outside "Earlier records". */
    anyEntryLine: payment.getByText(/ received .+ · recorded by .+ on /),
    earlier,
    earlierSummary: earlier.locator('summary'),
    voidedLine: (voidedAt: string, voidedBy: string, reason: string) =>
      earlier.getByText(collectionCopy.voidedEntry(voidedAt, voidedBy, reason)),
    // record dialog
    recordDialog,
    recordHeading: recordDialog.getByRole('heading', { name: textPattern(collectionCopy.recordTitle, true) }),
    amount: recordDialog.getByLabel(collectionCopy.amountLabel, { exact: true }),
    receivedAt: recordDialog.getByLabel(collectionCopy.receivedAtLabel, { exact: true }),
    timeHint: recordDialog.getByText(collectionCopy.timeHint, { exact: true }),
    /** The note textarea under whichever label it has now ("Note (optional)" or "Note (required)"). */
    note: recordDialog.getByRole('textbox', { name: /^Note \((optional|required)\)$/ }),
    noteLabel: (kind: 'optional' | 'required') => recordDialog.getByLabel(
      kind === 'optional' ? collectionCopy.noteOptional : collectionCopy.noteRequired, { exact: true }),
    hint: (difference: string, direction: 'more' | 'less') => recordDialog.getByText(collectionCopy.hint(difference, direction)),
    recordBack: recordDialog.getByRole('button', { name: collectionCopy.back, exact: true }),
    recordSubmit: recordDialog.getByRole('button', { name: collectionCopy.submit, exact: true }),
    recordAlerts: recordDialog.getByRole('alert'),
    recordError: (text: string) => recordDialog.getByRole('alert').filter({ hasText: textPattern(text) }),
    // void dialog
    voidDialog,
    voidHeading: voidDialog.getByRole('heading', { name: textPattern(collectionCopy.voidTitle, true) }),
    reason: voidDialog.getByLabel(collectionCopy.reasonLabel, { exact: true }),
    voidBack: voidDialog.getByRole('button', { name: collectionCopy.back, exact: true }),
    voidSubmit: voidDialog.getByRole('button', { name: collectionCopy.voidCollection, exact: true }),
    voidAlerts: voidDialog.getByRole('alert'),
    // notices
    recordedNotice: polite.filter({ hasText: collectionCopy.recorded }),
    voidedNotice: polite.filter({ hasText: collectionCopy.voided }),
    wentThroughNotice: main.getByRole('alert').filter({ hasText: collectionCopy.wentThrough }),
    /** Opens the record dialog from the header and checks its title and body for `trackingNumber`. */
    openRecord: async (trackingNumber: string): Promise<void> => {
      await ui.recordButton.click();
      await expect(ui.recordHeading).toBeVisible();
      await expect(recordDialog).toContainText(collectionCopy.recordBody(trackingNumber));
    },
    /** Opens the void dialog from the Payment disclosure and checks its title and body. */
    openVoid: async (): Promise<void> => {
      await ui.voidButton.click();
      await expect(ui.voidHeading).toBeVisible();
      await expect(voidDialog).toContainText(collectionCopy.voidBody);
    },
    /** Fills the given record fields (the others keep their prefill) without sending anything. */
    fillRecord: async (input: RecordInput): Promise<void> => {
      if (input.amount !== undefined) await ui.amount.fill(input.amount);
      if (input.receivedAt !== undefined) await ui.receivedAt.fill(input.receivedAt);
      if (input.note !== undefined) await ui.note.fill(input.note);
    },
    /** Fills the open record dialog and presses **Record collection**; the answer (after a `409`, and its reload). */
    record: async (input: RecordInput = {}): Promise<Response> => {
      await ui.fillRecord(input);
      const answer = collectionResponseWhere(page);
      const reloaded = answeredWhere(page, isStaffDetailRequest);
      await ui.recordSubmit.click();
      return afterAnswer(answer, reloaded);
    },
    /** Fills the open void dialog with `reason` and presses **Void collection**; the answer (after a `409`, and its reload). */
    void: async (reason: string): Promise<Response> => {
      await ui.reason.fill(reason);
      const answer = voidResponseWhere(page);
      const reloaded = answeredWhere(page, isStaffDetailRequest);
      await ui.voidSubmit.click();
      return afterAnswer(answer, reloaded);
    },
  };
  return ui;
}
export type CollectionUi = ReturnType<typeof collectionUi>;
