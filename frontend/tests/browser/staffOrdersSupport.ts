import { expect, type APIResponse, type Locator, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { errorMessages, type ApiSession, type ErrorCode } from './apiSession';
import { moneyPattern, storedOrders, trackingNumberPattern, type StoredOrder } from './checkoutSupport';
import { capturedMessages, type CapturedFile } from './notificationStatus';
import {
  detailDeliveryKeys, detailSummaryKeys, expectSame, forbiddenOrderKeys, orderSnapshot, type OrderSnapshot,
} from './orderHistorySupport';
import { lowerUuid } from './storefrontSupport';
import type { Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 34 (staff Order review and confirmation) end-to-end helpers: the test-owned contract of plan §4 and §7, pure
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
  queuePage: '/staff/orders',
  detailPage: (orderId: string) => `/staff/orders/${orderId}`,
} as const;

/** The fixed queue page size (D10). */
export const staffQueuePageSize = 20;

export const staffOrderStatuses = ['PLACED', 'CONFIRMED'] as const;
export type StaffOrderStatus = typeof staffOrderStatuses[number];
/** A queue tab: a status filter, or `ALL` (no `status` key). */
export type QueueFilter = StaffOrderStatus | 'ALL';
export const reviewStates = ['PENDING', 'NOT_REQUIRED'] as const;
export type ReviewState = typeof reviewStates[number];
export const orderTypes = ['GUEST', 'ACCOUNT'] as const;
export type OrderType = typeof orderTypes[number];

/** The English `staffOrders` strings of plan §7.2–7.3 and §13 as the specs read them. */
export const staffOrdersCopy = {
  /** The `/staff` link and the queue heading. */
  ordersLink: 'Orders',
  title: 'Orders',
  tabs: { PLACED: 'Placed', CONFIRMED: 'Confirmed', ALL: 'All' },
  columns: ['Order', 'Type', 'Status', 'Review', 'Payment', 'Total'],
  status: { PLACED: 'Placed', CONFIRMED: 'Confirmed' },
  review: { PENDING: 'Review pending', NOT_REQUIRED: 'Not needed' },
  type: { GUEST: 'Guest', ACCOUNT: 'Account' },
  cashOnDelivery: 'Cash on Delivery',
  /** Ticket 27 (A16): the online method label of the detail header and the queue's Payment cell. */
  onlinePayment: 'Online payment',
  online: 'Online',
  showing: (from: number, to: number, total: number) => `Showing ${from}–${to} of ${total}`,
  previous: 'Previous',
  next: 'Next',
  empty: { PLACED: 'No placed orders.', CONFIRMED: 'No confirmed orders.', ALL: 'No orders yet.' },
  retry: 'Try again',
  meta: (time: string) => `Placed ${time} · Cash on Delivery`,
  /** Ticket 27: the detail header for the stored method. */
  metaFor: (time: string, method: StaffPaymentMethod) =>
    `Placed ${time} · ${method === 'ONLINE' ? 'Online payment' : 'Cash on Delivery'}`,
  confirm: 'Confirm order',
  dialogTitle: 'Confirm this order?',
  dialogBody: 'You have checked that every product can be supplied and that the payment arrangement is in order. '
    + 'Cash on Delivery stays uncollected until delivery.',
  /** Ticket 27 (A16): `staffOrders.confirmBodyOnline`, the dialog statement for an `ONLINE` Order. */
  confirmBodyOnline: 'You have checked that every product can be supplied and that the payment arrangement is in order. '
    + 'Online payment may not have arrived yet.',
  cancel: 'Cancel',
  requiresReview: 'Requires review',
  items: 'Items',
  saving: 'Saving',
  delivery: 'Delivery',
  total: 'Total',
  deliveryDetails: 'Delivery details',
  payment: 'Payment',
  paymentState: 'Cash on Delivery · not collected',
  /** Ticket 27 (A16): the Payment disclosure of an `ONLINE` Order. */
  onlinePaymentState: 'Online payment · not collected',
  history: 'History',
  placedEntry: (time: string) => `Placed · ${time}`,
  confirmedEntry: (time: string, username: string) => `Confirmed · ${time} · ${username}`,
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
/** Ticket 27 (A16): the queue's Payment cell of an `ONLINE` Order. */
export const onlinePaymentCellText = /^\s*Online\s*$/;

/** Ticket 27: the payment methods a staff view accepts; any other value fails the checks. */
export const staffPaymentMethods = ['COD', 'ONLINE'] as const;
export type StaffPaymentMethod = typeof staffPaymentMethods[number];

export const queuePageKeys = ['items', 'page', 'size', 'totalItems'];
export const queueItemKeys = ['id', 'orderType', 'paymentMethod', 'placedAt', 'review', 'status', 'total', 'trackingNumber'];
export const staffDetailKeys = [
  'delivery', 'guestAccess', 'history', 'id', 'lines', 'orderType', 'payment', 'placedAt', 'review', 'status', 'summary',
  'trackingNumber', 'version',
];
export const staffLineKeys = ['genericName', 'lineTotal', 'name', 'quantity', 'requiresReview', 'saleUnit', 'unitPrice'];
export const staffSummaryKeys = detailSummaryKeys;
export const staffDeliveryKeys = detailDeliveryKeys;
export const paymentKeys = ['method', 'state'];
export const historyEntryKeys = ['actor', 'at', 'status'];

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
  review: ReviewState; paymentMethod: StaffPaymentMethod; total: string;
};
export type QueuePage = { items: QueueItem[]; page: number; size: number; totalItems: number };
export type StaffLine = {
  name: string; genericName: string | null; saleUnit: string; quantity: number; unitPrice: string; lineTotal: string;
  requiresReview: boolean;
};
export type HistoryEntry = { status: StaffOrderStatus; at: string; actor: string | null };
export type StaffOrderDetail = {
  id: string; trackingNumber: string; version: number; orderType: OrderType; status: StaffOrderStatus;
  review: ReviewState; payment: { method: StaffPaymentMethod; state: 'NOT_COLLECTED' }; placedAt: string; lines: StaffLine[];
  summary: { items: string; saving: string; deliveryFee: string; total: string };
  delivery: { recipientName: string; mobile: string; addressLine: string; city: string };
  history: HistoryEntry[];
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
  const found = keysDeep(body).filter((key) => forbiddenStaffOrderKeys.includes(key));
  expect(found, 'no internal Order or profile field').toEqual([]);
}

/** An ISO-8601 UTC instant (`Z`), as plan §4.1 fixes. */
function expectInstant(value: unknown, what: string): void {
  expect(typeof value === 'string' && value.length <= 40 && /Z$/.test(value) && !Number.isNaN(Date.parse(value)),
    `${what} is a UTC instant`).toBe(true);
}

/**
 * Asserts a queue body of plan §4.2 and returns it typed: exact keys, `page`, `size: 20`, the item count a consistent
 * count and page give (`min(20, totalItems − page × 20)`, so a page past the end is empty), each item with exact keys,
 * a lower-case UUID, a Tracking Number, known enums, `COD` or `ONLINE` (Ticket 27), a UTC instant and a money total; for a filtered tab every
 * item has that status. Sort (D10): Placed `placedAt` ascending with ids ascending on equal `placedAt` strings;
 * Confirmed and All descending with ids descending. Instants are compared as times (`Instant.toString` prints 0, 3 or
 * 6 fraction digits), ids only on equal strings. No internal key. Pure.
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
  const ascending = options.status === 'PLACED';
  for (const [index, item] of view.items.entries()) {
    expectKeys(item, queueItemKeys, `item ${index}`);
    expect(lowerUuid.test(item.id), `item ${index} id is a lower-case UUID`).toBe(true);
    expect(trackingNumberPattern.test(item.trackingNumber), `item ${index} Tracking Number format`).toBe(true);
    expectInstant(item.placedAt, `item ${index} placedAt`);
    expect(orderTypes.includes(item.orderType), `item ${index} orderType`).toBe(true);
    expect(staffOrderStatuses.includes(item.status), `item ${index} status`).toBe(true);
    if (options.status !== 'ALL') expect(item.status, `item ${index} has the tab's status`).toBe(options.status);
    expect(reviewStates.includes(item.review), `item ${index} review`).toBe(true);
    expect(staffPaymentMethods.includes(item.paymentMethod), `item ${index} paymentMethod is COD or ONLINE`).toBe(true);
    expect(moneyPattern.test(item.total), `item ${index} total is a money string`).toBe(true);
    if (index === 0) continue;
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
 * Asserts a staff detail body of plan §4.3 against the database snapshot `stored` and returns it typed: exact keys at
 * every level; the stored Tracking Number, status, lines (with `genericName` and `requiresReview` from
 * `requireValidation`), totals and delivery snapshot; `orderType` from the stored customer; `review` `PENDING` exactly
 * when a stored line needs validation; payment `{stored method, NOT_COLLECTED}` (Ticket 27: `COD` or `ONLINE`); a history that starts with the placement
 * (`actor` null, `at` = `placedAt`), then one `CONFIRMED` entry when confirmed, and a `version` equal to the number of
 * transitions, and `guestAccess` (Ticket 45): null for an account Order, exactly `{credentialVersion}` (integer from 1)
 * for a guest Order. `options` pins the id and `placedAt` when the caller knows them. No internal key. Pure.
 */
export function expectStaffOrderDetail(body: unknown, stored: StoredOrder,
  options: { id?: string; placedAt?: string } = {}): StaffOrderDetail {
  expectKeys(body, staffDetailKeys, 'staff Order detail');
  const detail = body as StaffOrderDetail;
  expect(lowerUuid.test(detail.id), 'id is a lower-case UUID').toBe(true);
  if (options.id !== undefined) expect(detail.id === options.id, 'the expected Order id').toBe(true);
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
  expect(detail.review, 'review follows the stored lines')
    .toBe(stored.lines.some((line) => line.requireValidation) ? 'PENDING' : 'NOT_REQUIRED');
  expectKeys(detail.payment, paymentKeys, 'payment');
  expect(staffPaymentMethods.includes(stored.paymentMethod as StaffPaymentMethod), 'the stored method is known').toBe(true);
  expect(detail.payment, 'the stored method, not collected').toEqual({ method: stored.paymentMethod, state: 'NOT_COLLECTED' });
  expectInstant(detail.placedAt, 'placedAt');
  if (options.placedAt !== undefined) expect(detail.placedAt, 'placedAt').toBe(options.placedAt);

  expect(Array.isArray(detail.lines), 'lines is an array').toBe(true);
  expect(detail.lines.length, 'one line per stored line').toBe(stored.lines.length);
  for (const [index, line] of detail.lines.entries()) {
    expectKeys(line, staffLineKeys, `line ${index}`);
    const snapshot = stored.lines[index];
    expectSame(line, {
      name: snapshot.name, genericName: snapshot.genericName, saleUnit: snapshot.saleUnit, quantity: snapshot.quantity,
      unitPrice: snapshot.unitPrice, lineTotal: snapshot.lineTotal, requiresReview: snapshot.requireValidation,
    }, `line ${index} is the stored snapshot`);
  }
  expectKeys(detail.summary, staffSummaryKeys, 'summary');
  expect(detail.summary, 'summary is the stored totals').toEqual({
    items: stored.itemsTotal, saving: stored.savingTotal, deliveryFee: stored.deliveryFee, total: stored.originalTotal,
  });
  expectKeys(detail.delivery, staffDeliveryKeys, 'delivery');
  expectSame(detail.delivery, {
    recipientName: stored.recipientName, mobile: stored.mobile, addressLine: stored.addressLine, city: stored.city,
  }, 'delivery is the stored snapshot');

  expect(Array.isArray(detail.history) && detail.history.length > 0, 'history has the placement').toBe(true);
  for (const [index, entry] of detail.history.entries()) {
    expectKeys(entry, historyEntryKeys, `history ${index}`);
    expectInstant(entry.at, `history ${index} at`);
    expect(entry.actor === null || (typeof entry.actor === 'string' && entry.actor.length > 0), `history ${index} actor`)
      .toBe(true);
  }
  expect(detail.history[0], 'the placement entry').toEqual({ status: 'PLACED', at: detail.placedAt, actor: null });
  const transitions = detail.history.slice(1);
  expect(transitions.map((entry) => entry.status), 'one CONFIRMED entry once confirmed')
    .toEqual(detail.status === 'CONFIRMED' ? ['CONFIRMED'] : []);
  for (const [index, entry] of transitions.entries()) {
    expect(Date.parse(entry.at) >= Date.parse(detail.placedAt), `transition ${index} is not before the placement`).toBe(true);
  }
  expect(Number.isInteger(detail.version) && detail.version >= 0, 'version is a non-negative integer').toBe(true);
  expect(detail.version, 'version counts the transitions').toBe(transitions.length);
  expectNoForbiddenKeys(body);
  return detail;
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

/** A `200` detail (or confirm) response that passes `expectStaffOrderDetail`. */
export async function expectStaffDetailResponse(response: APIResponse | Response, stored: StoredOrder,
  options: { id?: string; placedAt?: string } = {}): Promise<StaffOrderDetail> {
  return expectStaffOrderDetail(await expectStaffJson(response), stored, options);
}

const pagePattern = /^(0|[1-9][0-9]{0,8})$/;

/**
 * Asserts a queue request's query (`URL.search`) uses only plan §4.2's keys, each at most once: `status` (`PLACED` or
 * `CONFIRMED`; absent for All) and `page`. Returns the filter and page it asks for (page 0 when absent). Pure.
 */
export function expectQueueQuery(search: string): { status: QueueFilter; page: number } {
  const params = new URLSearchParams(search);
  const keys = [...params.keys()];
  expect(keys.every((key) => key === 'status' || key === 'page'), 'only the status and page keys').toBe(true);
  expect(new Set(keys).size, 'no repeated key').toBe(keys.length);
  const status = params.get('status');
  const page = params.get('page');
  if (status !== null) expect(staffOrderStatuses.includes(status as StaffOrderStatus), 'a known status').toBe(true);
  if (page !== null) expect(pagePattern.test(page), 'a page number').toBe(true);
  return { status: (status ?? 'ALL') as QueueFilter, page: page === null ? 0 : Number(page) };
}

/** The queue query for a tab and page: `?status=PLACED&page=0`, or `?page=0` for All. */
export function queueQuery(status: QueueFilter, page = 0): string {
  return status === 'ALL' ? `?page=${page}` : `?status=${status}&page=${page}`;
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

function checkedTrackingNumber(helper: string, trackingNumber: string): string {
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error(`${helper} accepts only a Tracking Number`);
  return trackingNumber;
}

function orderIdSql(schema: string, trackingNumber: string): string {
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
  return new RegExp(`^${text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')}$`);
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
    .filter({ has: page.locator('summary').filter({ hasText: exactly(name) }) });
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
    guestChip: chip(staffOrdersCopy.type.GUEST),
    meta: main.getByText(/^Placed .+ · Cash on Delivery$/),
    /** Ticket 27: the header for the stored method ("Placed … · Online payment" for `ONLINE`). */
    metaFor: (method: StaffPaymentMethod) =>
      main.getByText(new RegExp(`^Placed .+ · ${method === 'ONLINE' ? 'Online payment' : 'Cash on Delivery'}$`)),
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
    history: disclosure(staffOrdersCopy.history),
    /** Opens a disclosure by its summary when it is closed. */
    open: async (details: Locator): Promise<void> => {
      if (!await details.evaluate((element) => (element as HTMLDetailsElement).open)) {
        await details.locator('summary').click();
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
 * Opens `orderId`'s staff detail page and returns its checked answer. The confirm control is offered only for
 * `PLACED`, so the caller asserts the control against the returned status.
 */
export async function openStaffDetail(page: Page, orderId: string, stored: StoredOrder): Promise<StaffOrderDetail> {
  const answered = staffDetailResponseWhere(page);
  await page.goto(staffOrderRoutes.detailPage(orderId));
  return expectStaffDetailResponse(await answered, stored, { id: orderId });
}

/**
 * Confirms through the page: presses **Confirm order**, checks the dialog's statement, presses the dialog's
 * **Confirm order** and returns the confirm answer (not checked, so a `409` can be asserted). Ticket 27: `dialogBody`
 * is the expected statement (`staffOrdersCopy.confirmBodyOnline` for an `ONLINE` Order).
 */
export async function confirmInPage(page: Page, dialogBody: string = staffOrdersCopy.dialogBody): Promise<Response> {
  const ui = staffDetailUi(page);
  await ui.confirm.click();
  await expect(ui.dialog).toBeVisible();
  await expect(ui.dialogHeading).toBeVisible();
  await expect(ui.dialog).toContainText(dialogBody);
  const answered = confirmResponseWhere(page);
  await ui.dialogConfirm.click();
  return answered;
}
