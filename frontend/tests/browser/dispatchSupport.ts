import { randomBytes } from 'node:crypto';
import {
  expect, type APIRequestContext, type APIResponse, type Browser, type BrowserContext, type Locator, type Page, type Response,
} from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { moneyPattern, trackingNumberPattern, type StoredOrder } from './checkoutSupport';
import type { FixtureOrder } from './manualReviewSupport';
import { reviewApi } from './manualReviewSupport';
import { forbiddenOrderKeys, revisedFigures } from './orderHistorySupport';
import {
  checkedTrackingNumber, expectInstant, expectStaffDetailResponse, expectStaffJson, orderIdSql, orderVersion, staffDetailUi,
  staffOrdersApi, storedOrderOf, type StaffOrderDetail,
} from './staffOrdersSupport';
import { registerThroughApi, signIn, syntheticCustomer, type Customer } from './support';
import { apiUrl, checkedTarget, frontendUrl, grantRole, psql } from './testApi';

/**
 * Ticket 40 dispatch helpers for the browser specs (e2e plan §5): the staff dispatch and delivery routes, the copy of
 * implementation plan §8 and §10.1, the delivery item and page checks, an API client, DeliveryPerson and ready-Order
 * builders, SQL readers by Tracking Number, request matchers, and the page objects of the staff Delivery person card
 * with its dialogs and of `/delivery`. Ticket 34's queue and detail helpers stay in `staffOrdersSupport.ts`, Ticket 37's
 * review helpers in `manualReviewSupport.ts`.
 *
 * Written test-first on 2026-12-09, before the feature: every check follows the implementation plan's contract.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The routes of implementation plan §4.1 and the delivery page (§8). */
export const dispatchRoutes = {
  deliveryPeople: '/api/staff/delivery-people',
  ready: (orderId: string) => `/api/staff/orders/${orderId}/ready`,
  assignment: (orderId: string) => `/api/staff/orders/${orderId}/assignment`,
  deliveryOrders: '/api/delivery/orders',
  deliveryList: (status: DeliveryStatus, page = 0) => `/api/delivery/orders?status=${status}&page=${page}`,
  pickup: (orderId: string) => `/api/delivery/orders/${orderId}/pickup`,
  deliveryPage: '/delivery',
} as const;

/** The delivery list's `status` values (D15), in tab order (the default tab is To deliver since Ticket 41 D17). */
export const deliveryStatuses = ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'] as const;
export type DeliveryStatus = typeof deliveryStatuses[number];
/** The statuses a delivery item may carry: the list's two and the Delivered and Failed answers of Ticket 41 (§4.2, D13). */
export const deliveryItemStatuses = [...deliveryStatuses, 'DELIVERED', 'FAILED_DELIVERY'] as const;
export type DeliveryItemStatus = typeof deliveryItemStatuses[number];
export const deliveryPageSize = 20;
/** D17: the picker lists at most this many eligible people, ordered by username. */
export const deliveryPeopleLimit = 200;

/** The English `dispatch.*` strings of implementation plan §10.1 (staff detail) as the specs read them. */
export const dispatchCopy = {
  markReady: 'Mark ready for delivery',
  dialogTitle: 'Mark ready for delivery?',
  dialogBody: 'The parcel is packed and handed to the delivery person you choose. Pickup is allowed only after any '
    + 'required review is approved.',
  /** The dialog select's label and the card's title. */
  deliveryPerson: 'Delivery person',
  noneAvailable: 'No delivery person is available. Ask an Admin to give someone the Delivery Person role.',
  confirm: 'Mark ready',
  back: 'Back',
  notAssigned: 'Not assigned',
  change: 'Change delivery person',
  /** The change dialog's submit, pinned to **Change** (the plan words only the page control; docs/ticket-40-e2e.md, Deviations). */
  changeSubmit: 'Change',
  ineligible: 'This person can no longer deliver. Choose someone else.',
  readyNotice: 'Order is ready for delivery.',
  changedNotice: 'Delivery person changed.',
  readyEntry: (time: string, username: string, deliveryPerson: string) =>
    `Ready for delivery · ${time} · ${username} (to ${deliveryPerson})`,
  changedEntry: (deliveryPerson: string, time: string, username: string) =>
    `Delivery person changed to ${deliveryPerson} · ${time} · ${username}`,
  outEntry: (time: string, deliveryPerson: string) => `Out for delivery · ${time} · ${deliveryPerson}`,
  formerUser: 'a former user',
  /** `dispatch.wentThrough` (Ticket 41 reuses it for retry, return and a staff failed attempt). */
  wentThrough: 'Your change went through.',
} as const;

/** The English `delivery.*` and `account.myDeliveries` strings of implementation plan §8. */
export const deliveryCopy = {
  accountLink: 'My deliveries',
  title: 'My deliveries',
  loading: 'Loading your deliveries…',
  /** Ticket 41 D17: **To deliver** replaces Ticket 40's **On the way** and is the default tab. */
  tabs: { READY_FOR_DELIVERY: 'Ready to pick up', OUT_FOR_DELIVERY: 'To deliver' },
  status: { READY_FOR_DELIVERY: 'Ready for delivery', OUT_FOR_DELIVERY: 'Out for delivery' },
  /** The "N products" disclosure summary; one line may read "1 product". */
  products: /^\d+ products?$/,
  cashLabel: 'Cash to collect',
  pickedUp: 'Picked up',
  notReady: 'Not ready for pickup yet. Check with the store.',
  dialogTitle: 'Picked up this parcel?',
  dialogBody: (trackingNumber: string) => `Confirm you have the parcel for ${trackingNumber}.`,
  back: 'Back',
  done: 'Picked up.',
  changed: 'This order changed. Check it and try again.',
  notAssigned: 'This order is no longer assigned to you.',
  empty: { READY_FOR_DELIVERY: 'Nothing to pick up.', OUT_FOR_DELIVERY: 'Nothing to deliver.' },
  retry: 'Try again',
} as const;

/**
 * The "Cash to collect" row for `amount` (a 2-decimal string): the storefront's taka form, with or without a space after
 * the sign and with or without thousands separators. Pure.
 */
export function cashPattern(amount: string): RegExp {
  if (!moneyPattern.test(amount)) throw new Error('cashPattern needs a money string');
  const [whole, fraction] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',?');
  return new RegExp(`${deliveryCopy.cashLabel}\\s*৳\\s?${grouped}\\.${fraction}`);
}

/** D14 and Ticket 41 D13: the delivery item's exact keys (sorted). */
export const deliveryItemKeys = [
  'addressLine', 'cancellationRequested', 'cashToCollect', 'city', 'id', 'lines', 'mobile', 'pickupAllowed', 'previousAttempt', 'recipientName',
  'status', 'trackingNumber', 'version',
];
/** Ticket 41 §4.2: `previousAttempt` is `null` or exactly these keys. */
export const previousAttemptKeys = ['at', 'note'];
export const deliveryLineKeys = ['name', 'quantity', 'saleUnit'];
export const deliveryPageKeys = ['items', 'page', 'size', 'totalItems'];
export const deliveryPeopleKeys = ['items', 'totalItems'];
export const deliveryPersonEntryKeys = ['id', 'username'];

/**
 * Keys a delivery answer never holds at any depth (D14, e2e plan §5): Ticket 33's internal keys (incl. `username`),
 * customer identity, the address book, prices per line, generic names, review fields, history and the assignee.
 */
export const forbiddenDeliveryKeys = [...new Set([
  ...forbiddenOrderKeys, 'customerId', 'customerUsername', 'email', 'addresses', 'addressBook', 'unitPrice',
  'lineTotal', 'genericName', 'requiresReview', 'review', 'reviews', 'reason', 'history', 'deliveryPerson',
  'assignments', 'summary', 'total', 'delivery', 'payment', 'guestAccess', 'contentsRevision', 'actor',
])];

export type DeliveryLine = { name: string; saleUnit: string; quantity: number };
export type DeliveryItem = {
  id: string; trackingNumber: string; version: number; status: DeliveryItemStatus; pickupAllowed: boolean;
  recipientName: string; mobile: string; addressLine: string; city: string; lines: DeliveryLine[]; cashToCollect: string;
  previousAttempt: { at: string; note: string } | null;
  /** Ticket 43 (D11): true only on a list item at Out with a Cancellation Request; false in every answer. */
  cancellationRequested: boolean;
};
export type DeliveryPage = { items: DeliveryItem[]; page: number; size: number; totalItems: number };
export type DeliveryPerson = { id: string; username: string };
export type DeliveryPeople = { items: DeliveryPerson[]; totalItems: number };

const lowerUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const pagePattern = /^(0|[1-9][0-9]{0,8})$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)]);
}

function expectKeys(value: unknown, keys: string[], what: string): void {
  expect(isObject(value), `${what} is a JSON object`).toBe(true);
  expect(Object.keys(value as object).sort(), `${what} keys`).toEqual(keys);
}

function expectText(value: unknown, what: string): void {
  expect(typeof value === 'string' && value.trim() !== '', `${what} is non-empty text`).toBe(true);
}

/** What `expectDeliveryItem` pins beyond the shape. */
export type DeliveryExpectation = {
  /** The database snapshot: recipient, address, lines (name, sale unit, quantity) and `cashToCollect` = the total. */
  stored?: StoredOrder;
  id?: string;
  status?: DeliveryItemStatus;
  pickupAllowed?: boolean;
  version?: number;
  /** The latest failed attempt (Ticket 41 D13): `null` for none, else its exact note (the instant is only checked as one). */
  previousAttempt?: { note: string } | null;
  /** Ticket 43: the expected `cancellationRequested` (default: any boolean; true needs the Out status). */
  cancellationRequested?: boolean;
  /**
   * Ticket 39 (D15): the Order was revised, so `quantities` (one per stored line) are the current quantities: the card
   * lists only lines above 0 and `cashToCollect` is the revised payable. Needs `stored`.
   */
  revised?: { quantities: number[] };
};

/**
 * Asserts a delivery item (D14, §4.4; also the pickup answer): exactly the D14 keys, a lower-case id, a Tracking
 * Number, a non-negative integer version, a status of `statuses` (the list's two; Ticket 41's answers pass
 * `deliveryItemStatuses`), `pickupAllowed` false in every status but Ready, the recipient text, at least one line of
 * exactly `{name, saleUnit, quantity}`, a money `cashToCollect` and `previousAttempt` (`null` or exactly `{at, note}`: a
 * UTC instant and a note of 1–500 characters); no forbidden key at any depth. With `expected.stored`, every value
 * equals the snapshot (`cashToCollect` = `original_total`, OD9). Pure. Returns the item.
 */
export function expectDeliveryItem(body: unknown, expected: DeliveryExpectation = {},
  statuses: readonly DeliveryItemStatus[] = deliveryStatuses): DeliveryItem {
  expectKeys(body, deliveryItemKeys, 'delivery item');
  const item = body as DeliveryItem;
  expect(lowerUuid.test(item.id), 'id is a lower-case UUID').toBe(true);
  expect(trackingNumberPattern.test(item.trackingNumber), 'Tracking Number format').toBe(true);
  expect(Number.isInteger(item.version) && item.version >= 0, 'version is a non-negative integer').toBe(true);
  expect(statuses.includes(item.status), 'a delivery status').toBe(true);
  expect(typeof item.pickupAllowed, 'pickupAllowed is a boolean').toBe('boolean');
  expect(typeof item.cancellationRequested, 'cancellationRequested is a boolean').toBe('boolean');
  expect(Object.keys(body as object).indexOf('cancellationRequested'), 'cancellationRequested follows previousAttempt')
    .toBe(Object.keys(body as object).indexOf('previousAttempt') + 1);
  if (item.cancellationRequested) expect(item.status, 'a request is flagged only at Out').toBe('OUT_FOR_DELIVERY');
  if (item.status !== 'READY_FOR_DELIVERY') expect(item.pickupAllowed, 'no pickup but while Ready').toBe(false);
  if (item.previousAttempt !== null) {
    expectKeys(item.previousAttempt, previousAttemptKeys, 'previousAttempt');
    expectInstant(item.previousAttempt.at, 'previousAttempt.at');
    expect(typeof item.previousAttempt.note === 'string' && item.previousAttempt.note.trim() !== ''
      && item.previousAttempt.note.length <= 500, 'previousAttempt.note is 1-500 characters').toBe(true);
  }
  for (const key of ['recipientName', 'mobile', 'addressLine', 'city'] as const) expectText(item[key], key);
  expect(Array.isArray(item.lines) && item.lines.length > 0, 'lines is a non-empty array').toBe(true);
  for (const [index, line] of item.lines.entries()) {
    expectKeys(line, deliveryLineKeys, `line ${index}`);
    expectText(line.name, `line ${index} name`);
    expectText(line.saleUnit, `line ${index} saleUnit`);
    expect(Number.isInteger(line.quantity) && line.quantity > 0, `line ${index} quantity`).toBe(true);
  }
  expect(moneyPattern.test(item.cashToCollect), 'cashToCollect is a money string').toBe(true);
  expect(keysDeep(body).filter((key) => forbiddenDeliveryKeys.includes(key)), 'no forbidden delivery key').toEqual([]);

  if (expected.id !== undefined) expect(item.id === expected.id, 'the expected Order').toBe(true);
  if (expected.status !== undefined) expect(item.status, 'status').toBe(expected.status);
  if (expected.pickupAllowed !== undefined) expect(item.pickupAllowed, 'pickupAllowed').toBe(expected.pickupAllowed);
  if (expected.version !== undefined) expect(item.version, 'version').toBe(expected.version);
  if (expected.cancellationRequested !== undefined) {
    expect(item.cancellationRequested, 'cancellationRequested').toBe(expected.cancellationRequested);
  }
  if (expected.previousAttempt !== undefined) {
    expect(item.previousAttempt?.note ?? null, 'previousAttempt.note').toBe(expected.previousAttempt?.note ?? null);
  }
  const stored = expected.stored;
  if (stored !== undefined) {
    // Fixed messages: the values are personal data and never reach a report.
    expect(item.trackingNumber === stored.trackingNumber, 'the stored Tracking Number').toBe(true);
    expect(item.status, 'the stored status').toBe(stored.status);
    for (const key of ['recipientName', 'mobile', 'addressLine', 'city'] as const) {
      expect(item[key] === stored[key], `the stored ${key}`).toBe(true);
    }
    const quantities = expected.revised?.quantities ?? stored.lines.map((line) => line.quantity);
    expect(item.cashToCollect, 'cashToCollect is the current payable').toBe(revisedFigures(stored, quantities).total);
    const lines = stored.lines.map((line, index) => ({ line, quantity: quantities[index] }))
      .sort((a, b) => a.line.lineNumber - b.line.lineNumber).filter((entry) => entry.quantity > 0)
      .map((entry) => ({ name: entry.line.name, saleUnit: entry.line.saleUnit, quantity: entry.quantity }));
    expect(JSON.stringify(item.lines) === JSON.stringify(lines), 'the stored lines in order').toBe(true);
  }
  return item;
}

/**
 * Asserts a delivery page (§4.4, D15): exact keys, `page`, `size` 20, the item count of this page of `totalItems`,
 * every item a delivery item in `status`. The `placed_at ASC, id ASC` order has no key to check here (no `placedAt`
 * in the projection, D14); IT-40-03 owns it. Pure.
 */
export function expectDeliveryPage(body: unknown, options: { status: DeliveryStatus; page: number }): DeliveryPage {
  expectKeys(body, deliveryPageKeys, 'delivery page');
  const view = body as DeliveryPage;
  expect(view.page, 'page').toBe(options.page);
  expect(view.size, 'size').toBe(deliveryPageSize);
  expect(Number.isInteger(view.totalItems) && view.totalItems >= 0, 'totalItems').toBe(true);
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  const expectedCount = Math.max(0, Math.min(deliveryPageSize, view.totalItems - view.page * deliveryPageSize));
  expect(view.items.length, 'the item count of this page of totalItems').toBe(expectedCount);
  for (const item of view.items) expectDeliveryItem(item, { status: options.status });
  expect(new Set(view.items.map((item) => item.id)).size, 'no Order twice').toBe(view.items.length);
  return view;
}

/**
 * Asserts the delivery-people answer (§4.2, D17): exact keys, at most 200 entries of exactly `{id, username}` with
 * lower-case ids, usernames strictly ascending, `totalItems` at least the count. Pure.
 */
export function expectDeliveryPeople(body: unknown): DeliveryPeople {
  expectKeys(body, deliveryPeopleKeys, 'delivery people');
  const view = body as DeliveryPeople;
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  expect(view.items.length <= deliveryPeopleLimit, 'at most 200 people').toBe(true);
  expect(Number.isInteger(view.totalItems) && view.totalItems >= view.items.length, 'totalItems').toBe(true);
  if (view.totalItems <= deliveryPeopleLimit) expect(view.items.length, 'every person while under the cap').toBe(view.totalItems);
  for (const [index, person] of view.items.entries()) {
    expectKeys(person, deliveryPersonEntryKeys, `person ${index}`);
    expect(lowerUuid.test(person.id), `person ${index} id`).toBe(true);
    expectText(person.username, `person ${index} username`);
    if (index > 0) {
      expect(view.items[index - 1].username < person.username, `person ${index} follows by username`).toBe(true);
    }
  }
  return view;
}

/** A private delivery answer (`no-store`, a request id, no cookie) checked as a page. */
export async function expectDeliveryPageResponse(response: APIResponse | Response,
  options: { status: DeliveryStatus; page: number }): Promise<DeliveryPage> {
  return expectDeliveryPage(await expectStaffJson(response), options);
}

/** A private pickup answer checked as a delivery item. */
export async function expectDeliveryItemResponse(response: APIResponse | Response,
  expected: DeliveryExpectation = {}): Promise<DeliveryItem> {
  return expectDeliveryItem(await expectStaffJson(response), expected);
}

/** A private delivery-people answer. */
export async function expectDeliveryPeopleResponse(response: APIResponse | Response): Promise<DeliveryPeople> {
  return expectDeliveryPeople(await expectStaffJson(response));
}

/**
 * Asserts a delivery list request's query (§4.5): exactly `status` (one of the two values) and an optional `page`,
 * each once. Returns both.
 */
export function expectDeliveryQuery(search: string): { status: DeliveryStatus; page: number } {
  const params = new URLSearchParams(search);
  const keys = [...params.keys()];
  expect(keys.every((key) => key === 'status' || key === 'page'), 'only the status and page keys').toBe(true);
  expect(new Set(keys).size, 'no repeated key').toBe(keys.length);
  const status = params.get('status');
  expect(deliveryStatuses.includes(status as DeliveryStatus), 'a delivery status').toBe(true);
  const page = params.get('page');
  if (page !== null) expect(pagePattern.test(page), 'a page number').toBe(true);
  return { status: status as DeliveryStatus, page: page === null ? 0 : Number(page) };
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/** The dispatch and delivery routes over `session`; each returns the raw response. */
export function dispatchApi(session: ApiSession) {
  const json = { 'Content-Type': 'application/json' };
  return {
    deliveryPeople: () => session.call('GET', dispatchRoutes.deliveryPeople),
    ready: (orderId: string, version: number, deliveryPersonId: string) => session.call('POST',
      dispatchRoutes.ready(orderId), { data: JSON.stringify({ version, deliveryPersonId }), headers: json }),
    assignment: (orderId: string, version: number, deliveryPersonId: string) => session.call('POST',
      dispatchRoutes.assignment(orderId), { data: JSON.stringify({ version, deliveryPersonId }), headers: json }),
    deliveryOrders: (status: DeliveryStatus, page = 0) => session.call('GET', dispatchRoutes.deliveryList(status, page)),
    pickup: (orderId: string, version: number) => session.call('POST', dispatchRoutes.pickup(orderId), {
      data: JSON.stringify({ version }), headers: json,
    }),
    raw: (method: 'GET' | 'POST', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
  };
}
export type DispatchApi = ReturnType<typeof dispatchApi>;

/**
 * Every page of `status` that `session` sees, in API order (each page checked). Stops at the last page; a fresh
 * DeliveryPerson per test keeps it short.
 */
export async function deliveryItems(session: ApiSession, status: DeliveryStatus): Promise<DeliveryItem[]> {
  const items: DeliveryItem[] = [];
  for (let page = 0; ; page += 1) {
    const body = await expectDeliveryPageResponse(await dispatchApi(session).deliveryOrders(status, page), { status, page });
    items.push(...body.items);
    if ((page + 1) * deliveryPageSize >= body.totalItems) return items;
  }
}

/** The item of `trackingNumber` in `session`'s `status` list, or `null`. */
export async function findDelivery(session: ApiSession, trackingNumber: string, status: DeliveryStatus):
  Promise<DeliveryItem | null> {
  return (await deliveryItems(session, status)).find((item) => item.trackingNumber === trackingNumber) ?? null;
}

// ───────────────────────────────────────────── Fixtures ─────────────────────────────────────────────

/** A DeliveryPerson fixture: the user, the id the picker sends, and an API session of its own. */
export type DeliveryActor = { user: Customer; id: string; session: ApiSession };

/**
 * A username that sorts before the other fixtures (`journey.*`, D17's username order and 200 cap; e2e plan §4) and
 * before every DeliveryPerson made earlier in the run: one run's schema holds more than the picker's 200 of them, so
 * the newest must come first to be offered. The time counts down in eight base-36 digits and four random hex digits
 * follow, 18 characters within the backend's 20; fixed widths keep the order under any database collation.
 */
export function deliveryUsername(): string {
  const newestFirst = (36 ** 8 - 1 - Date.now()).toString(36).padStart(8, '0');
  return `aa.dp.${newestFirst}${randomBytes(2).toString('hex')}`;
}

/** The id of the User `username` (synthetic usernames only). */
export function userIdOf(username: string): string {
  const schema = checkedTarget('userIdOf', username);
  const id = psql(`SELECT id FROM ${schema}.users WHERE username = '${username}';`);
  if (!lowerUuid.test(id.toLowerCase())) throw new Error('userIdOf found no User');
  return id.toLowerCase();
}

/**
 * A new DeliveryPerson: registered through the API with `deliveryUsername()`, granted `DELIVERY_PERSON` in SQL as an
 * operator would, and signed in through the API (password only, R2).
 */
export async function deliveryPerson(request: APIRequestContext): Promise<DeliveryActor> {
  const user = await registerThroughApi(request, syntheticCustomer(deliveryUsername()));
  grantRole(user.username, 'DELIVERY_PERSON');
  return { user, id: userIdOf(user.username), session: await ApiSession.signIn(user) };
}

/**
 * A browser session for `user` (a DeliveryPerson, or any user a case signs in) in its own context, signed in through
 * the page with the password (R2); the page ends where sign-in lands (`/account` for a DeliveryPerson, unchanged). The
 * caller closes the context; when sign-in fails, the helper closes it first.
 */
export async function userContext(browser: Browser, user: Pick<Customer, 'username' | 'password'>,
  landing: string | null = '/account'): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    await signIn(page, user.username, user.password);
    if (landing !== null) await expect(page, 'signed in and landed').toHaveURL(landing);
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** A ready fixture Order: its placement values and the version after `ready`. */
export type ReadyOrder = FixtureOrder & { version: number };

/**
 * Confirms `order` through Ticket 34's route at the version read from the detail; returns the confirmed detail.
 */
export async function confirmOrder(staff: ApiSession, order: FixtureOrder, review?: 'APPROVED'): Promise<StaffOrderDetail> {
  const api = staffOrdersApi(staff);
  const expected = { id: order.orderId, ...(review ? { review } : {}) };
  const opened = await expectStaffDetailResponse(await api.detail(order.orderId), storedOrderOf(order.trackingNumber),
    { ...expected, version: orderVersion(order.trackingNumber) });
  return expectStaffDetailResponse(await api.confirm(order.orderId, opened.version), storedOrderOf(order.trackingNumber),
    { ...expected, version: orderVersion(order.trackingNumber) });
}

/**
 * The e2e plan §4 builder: confirm the placed `order` (unless already confirmed), approve it when `approve` is set (a
 * flagged or mixed Order), then `ready` it for `assignee`, all through the API as `staff`. Asserts the end state as a
 * positive control: `READY_FOR_DELIVERY`, `deliveryPerson` the assignee and eligible, one assignment, the version
 * `orderVersion` holds. Takes a placed fixture (any kind, account or guest), so the caller keeps the placement values.
 */
export async function readyOrder(staff: ApiSession, order: FixtureOrder, assignee: Pick<DeliveryActor, 'id' | 'user'>,
  options: { approve?: boolean; alreadyApproved?: boolean } = {}): Promise<ReadyOrder> {
  // `alreadyApproved` (Ticket 48): the caller approved a flagged Order itself (in the browser), so it reads APPROVED throughout.
  const api = staffOrdersApi(staff);
  let detail = await expectStaffDetailResponse(await api.detail(order.orderId), storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), ...(options.alreadyApproved ? { review: 'APPROVED' as const } : {}) });
  if (detail.status === 'PLACED') detail = await confirmOrder(staff, order, options.alreadyApproved ? 'APPROVED' : undefined);
  if (options.approve) {
    detail = await expectStaffDetailResponse(await reviewApi(staff).approve(order.orderId, detail.version),
      storedOrderOf(order.trackingNumber), { id: order.orderId, review: 'APPROVED', version: orderVersion(order.trackingNumber) });
  }
  const ready = await expectStaffDetailResponse(await dispatchApi(staff).ready(order.orderId, detail.version, assignee.id),
    storedOrderOf(order.trackingNumber), {
      id: order.orderId, version: orderVersion(order.trackingNumber),
      ...(options.approve || options.alreadyApproved ? { review: 'APPROVED' as const } : {}),
    });
  expect(ready.status, 'positive control: the Order is ready for delivery').toBe('READY_FOR_DELIVERY');
  expect(ready.deliveryPerson?.username === assignee.user.username && ready.deliveryPerson.eligible,
    'positive control: assigned to the eligible DeliveryPerson').toBe(true);
  expect(ready.assignments.length, 'one assignment').toBe(1);
  return { ...order, version: ready.version };
}

// ───────────────────────────────────────────── SQL readers ─────────────────────────────────────────────

export type AssignmentRow = {
  deliveryPerson: string | null; actor: string | null; occurredAt: string; orderVersion: number; hasRequestId: boolean;
};

/** The `order_assignments` rows of the Order with `trackingNumber`, oldest first (usernames, not ids). */
export function assignmentRows(trackingNumber: string): AssignmentRow[] {
  const schema = checkedTarget('assignmentRows');
  const order = orderIdSql(schema, checkedTrackingNumber('assignmentRows', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('deliveryPerson', d.username, 'actor', u.username,`
    + ` 'occurredAt', a.occurred_at, 'orderVersion', a.order_version, 'hasRequestId', a.request_id IS NOT NULL)`
    + ` ORDER BY a.occurred_at, a.order_version), '[]'::json)`
    + ` FROM ${schema}.order_assignments a LEFT JOIN ${schema}.users d ON d.id = a.delivery_person_user_id`
    + ` LEFT JOIN ${schema}.users u ON u.id = a.actor_user_id WHERE a.order_id = ${order};`);
  if (!rows) throw new Error('assignmentRows returned no database projection');
  return JSON.parse(rows) as AssignmentRow[];
}

/** The Order's `dispatched_contents_revision` (D8), `null` before pickup. */
export function dispatchedRevision(trackingNumber: string): number | null {
  const schema = checkedTarget('dispatchedRevision');
  const value = psql(`SELECT coalesce(dispatched_contents_revision::text, 'null') FROM ${schema}.orders`
    + ` WHERE tracking_number = '${checkedTrackingNumber('dispatchedRevision', trackingNumber)}';`);
  if (value === 'null') return null;
  if (!/^[0-9]+$/.test(value)) throw new Error('dispatchedRevision found no Order');
  return Number(value);
}

/** The username of the Order's current assignee (`orders.delivery_person_user_id`), `null` when none. */
export function assigneeOf(trackingNumber: string): string | null {
  const schema = checkedTarget('assigneeOf');
  const value = psql(`SELECT coalesce(u.username, '') FROM ${schema}.orders o`
    + ` LEFT JOIN ${schema}.users u ON u.id = o.delivery_person_user_id`
    + ` WHERE o.tracking_number = '${checkedTrackingNumber('assigneeOf', trackingNumber)}';`);
  return value === '' ? null : value;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const readyPath = /^\/api\/staff\/orders\/[^/]+\/ready$/;
const assignmentPath = /^\/api\/staff\/orders\/[^/]+\/assignment$/;
const pickupPath = /^\/api\/delivery\/orders\/[^/]+\/pickup$/;

/** `POST /api/staff/orders/{orderId}/ready` on the API origin. */
export const isReadyRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && readyPath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/assignment` on the API origin. */
export const isAssignmentRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && assignmentPath.test(url.pathname);
/** `POST /api/delivery/orders/{orderId}/pickup` on the API origin. */
export const isPickupRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && pickupPath.test(url.pathname);
/** `GET /api/delivery/orders?…` (the delivery list) on the API origin. */
export const isDeliveryOrdersRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === dispatchRoutes.deliveryOrders;
/** `GET /api/staff/delivery-people` on the API origin. */
export const isDeliveryPeopleRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === dispatchRoutes.deliveryPeople;
/** Any `/api/delivery/` request on the API origin. */
export const isDeliveryApiRequest: RequestMatch = (url) => url.origin === apiUrl
  && url.pathname.startsWith('/api/delivery/');

const responseWait = { timeout: 30_000 };

/** The next answered (not `401`) response of the page whose request `matches`; start it before the action. */
export function answeredWhere(page: Page, matches: RequestMatch): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && matches(new URL(response.url()), response.request().method()), responseWait);
}

/** The next answered (not `401`) ready response of the page; start it before the action. */
export function readyResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isReadyRequest);
}
/** The next answered (not `401`) assignment response of the page; start it before the action. */
export function assignmentResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isAssignmentRequest);
}
/** The next answered (not `401`) pickup response of the page; start it before the action. */
export function pickupResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isPickupRequest);
}
/** The next answered (not `401`) delivery list response of the page; start it before the action. */
export function deliveryOrdersResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isDeliveryOrdersRequest);
}
/** The next answered (not `401`) delivery-people response of the page; start it before the action. */
export function deliveryPeopleResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isDeliveryPeopleRequest);
}

/**
 * Counts the page's dispatch commands (ready, assignment, pickup, plus the `extra` kinds a caller names, as Ticket 41's
 * outcome commands) by kind: every request sent, and the outcomes that are not a `401` the session client resends.
 */
export function countDispatchCommands<Extra extends string = never>(page: Page, extra: [Extra, RequestMatch][] = []) {
  type Kind = 'ready' | 'assignment' | 'pickup' | Extra;
  const kinds: [Kind, RequestMatch][] = [['ready', isReadyRequest], ['assignment', isAssignmentRequest],
    ['pickup', isPickupRequest], ...extra];
  const kindOf = (url: URL, method: string) => kinds.find(([, matches]) => matches(url, method))?.[0];
  const sent: string[] = [];
  const outcomes: string[] = [];
  page.on('request', (request) => {
    const kind = kindOf(new URL(request.url()), request.method());
    if (kind) sent.push(kind);
  });
  page.on('requestfailed', (request) => {
    const kind = kindOf(new URL(request.url()), request.method());
    if (kind) outcomes.push(kind);
  });
  page.on('requestfinished', (request) => {
    const kind = kindOf(new URL(request.url()), request.method());
    if (!kind) return;
    void request.response().then((response) => { if (response?.status() !== 401) outcomes.push(kind); });
  });
  return {
    sent: (kind: Kind) => sent.filter((entry) => entry === kind).length,
    all: () => sent.length,
    outcomes: (kind: Kind) => outcomes.filter((entry) => entry === kind).length,
  };
}

/**
 * Navigates to `path` once the page's network is idle, so a navigation never cuts off a token refresh in flight (a
 * replayed refresh token revokes the session; e2e plan §4, Ticket 37 run 1). Specs use this, `deliveryUi` and
 * `queueUi` instead of a bare `goto`.
 */
export async function settledGoto(page: Page, path: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.goto(path);
}

/**
 * Opens a staff detail (or reloads it) with its answer awaited around the navigation, after the network is idle;
 * returns the checked detail.
 */
export async function openDispatchDetail(page: Page, order: { orderId: string; trackingNumber: string },
  expected: { review?: StaffOrderDetail['review']; revised?: { revisions: number; quantities: number[] } } = {}):
  Promise<StaffOrderDetail> {
  await page.waitForLoadState('networkidle');
  const answered = page.waitForResponse((response) => response.status() !== 401 && response.request().method() === 'GET'
    && new URL(response.url()).pathname === `/api/staff/orders/${order.orderId}`, responseWait);
  await page.goto(`/staff/orders/${order.orderId}`);
  return expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), ...expected });
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

function exactText(text: string): RegExp {
  return new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
}

/**
 * The staff detail's dispatch parts (implementation plan §10.1): **Mark ready for delivery** and its dialog, the
 * "Delivery person" card with **Change delivery person**, its dialog and the ineligible warning, the notices. Chips,
 * **Confirm order**, the disclosures (History) and the stale alert are `staffDetailUi`'s, which this extends.
 */
export function dispatchUi(page: Page) {
  const detail = staffDetailUi(page);
  const main = detail.main;
  const pageButton = (name: string) => main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${name}"]`);
  const readyDialog = page.getByRole('dialog').filter({ hasText: dispatchCopy.dialogTitle });
  const changeDialog = page.getByRole('dialog').filter({ hasNotText: dispatchCopy.dialogTitle })
    .filter({ has: page.getByLabel(dispatchCopy.deliveryPerson, { exact: true }) });
  // The card is a section labelled by its heading, so it is a named region.
  const card = main.getByRole('region', { name: dispatchCopy.deliveryPerson, exact: true });
  const cardHeading = card.getByRole('heading', { name: dispatchCopy.deliveryPerson, exact: true });
  const polite = (text: string) => main.locator('[role="status"], [aria-live="polite"]').filter({ hasText: text });
  return {
    ...detail,
    /** The page's **Mark ready for delivery** (never a dialog's). */
    markReady: pageButton(dispatchCopy.markReady),
    readyDialog,
    readyHeading: readyDialog.getByRole('heading', { name: dispatchCopy.dialogTitle, exact: true }),
    readyBody: readyDialog.getByText(dispatchCopy.dialogBody, { exact: true }),
    readyPicker: readyDialog.getByLabel(dispatchCopy.deliveryPerson, { exact: true }),
    noneAvailable: readyDialog.getByText(dispatchCopy.noneAvailable, { exact: true }),
    dialogMarkReady: readyDialog.getByRole('button', { name: dispatchCopy.confirm, exact: true }),
    readyBack: readyDialog.getByRole('button', { name: dispatchCopy.back, exact: true }),
    card,
    cardHeading,
    notAssigned: card.getByText(dispatchCopy.notAssigned, { exact: true }),
    /** The card's assignee text (the username alone), never a picker option or anything inside a dialog. */
    assignee: (username: string) => card.getByText(username, { exact: true })
      .and(card.locator('xpath=.//*[not(ancestor-or-self::dialog)][not(ancestor-or-self::select)]')),
    ineligible: card.getByText(dispatchCopy.ineligible, { exact: true }),
    /** The card's **Change delivery person** (never a dialog's). */
    change: pageButton(dispatchCopy.change),
    changeDialog,
    changePicker: changeDialog.getByLabel(dispatchCopy.deliveryPerson, { exact: true }),
    changeSubmit: changeDialog.getByRole('button', { name: dispatchCopy.changeSubmit, exact: true }),
    changeBack: changeDialog.getByRole('button', { name: dispatchCopy.back, exact: true }),
    readyNotice: polite(dispatchCopy.readyNotice),
    changedNotice: polite(dispatchCopy.changedNotice),
    /** Any **Mark ready**, **Change** or **Picked up** control on the page outside a dialog. */
    dispatchControls: main.locator('xpath=.//button[not(ancestor::dialog)]')
      .filter({ hasText: /^\s*(Mark ready for delivery|Change delivery person|Picked up)\s*$/ }),
    /** The usernames a picker offers (option labels, without a placeholder that has no value). */
    optionLabels: async (picker: Locator): Promise<string[]> => picker.locator('option').evaluateAll((options) =>
      (options as HTMLOptionElement[]).filter((option) => option.value !== '').map((option) => option.label.trim())),
    exactText,
  };
}
export type DispatchUi = ReturnType<typeof dispatchUi>;

/**
 * Marks the open `CONFIRMED` Order ready in the page: presses **Mark ready for delivery**, checks the dialog, waits
 * until its picker offers `username` (the plan does not say when the list is fetched, so no request is assumed; API-40-01
 * checks the delivery-people answer), chooses it and presses **Mark ready**. Returns the ready answer (not checked, so
 * a `409` can be asserted).
 */
export async function markReadyInPage(page: Page, username: string): Promise<Response> {
  const ui = dispatchUi(page);
  await ui.markReady.click();
  await expect(ui.readyHeading).toBeVisible();
  await expect(ui.readyBody).toBeVisible();
  await expect(ui.readyPicker.locator('option').filter({ hasText: exactText(username) })).toHaveCount(1);
  await ui.readyPicker.selectOption({ label: username });
  const answered = readyResponseWhere(page);
  await ui.dialogMarkReady.click();
  return answered;
}

/** Changes the delivery person in the page to `username` and returns the assignment answer (not checked). */
export async function changeDeliveryPersonInPage(page: Page, username: string): Promise<Response> {
  const ui = dispatchUi(page);
  await ui.change.click();
  await expect(ui.changeDialog).toBeVisible();
  await expect(ui.changePicker.locator('option').filter({ hasText: exactText(username) })).toHaveCount(1);
  await ui.changePicker.selectOption({ label: username });
  const answered = assignmentResponseWhere(page);
  await ui.changeSubmit.click();
  return answered;
}

/**
 * `/delivery` (implementation plan §8): heading, loading line, `aria-pressed` tabs, cards, the pickup dialog, the
 * polite outcome messages, empty states and the error `Alert`. `open()`, `reload()`, `selectTab()` and
 * `openFromAccount()` resolve with the settled, checked list answer and wait until the cards show exactly that page.
 * Since Ticket 41 the page opens on **To deliver** (Out for delivery); Ready to pick up needs `selectTab`.
 */
export function deliveryUi(page: Page) {
  const main = page.getByRole('main');
  const cards = main.locator('.delivery-card');
  const card = (trackingNumber: string) => cards.filter({ hasText: trackingNumber });
  const tab = (status: DeliveryStatus) => main.getByRole('button', { name: deliveryCopy.tabs[status], exact: true });
  const dialog = page.getByRole('dialog').filter({ hasText: deliveryCopy.dialogTitle });
  const polite = main.locator('[role="status"], [aria-live="polite"]');
  const trackingNumbers = async (): Promise<string[]> => (await cards.allInnerTexts())
    .map((text) => /MW-[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(text)?.[0] ?? '');

  /** Runs `action`, then checks the list answer it caused and waits for the cards to show exactly that page. */
  const load = async (action: () => Promise<unknown>): Promise<DeliveryPage> => {
    const answered = deliveryOrdersResponseWhere(page);
    await action();
    return settle(await answered);
  };
  /** Checks a list answer the page caused and waits for the cards to show exactly that page. */
  const settle = async (response: Response): Promise<DeliveryPage> => {
    const asked = expectDeliveryQuery(new URL(response.url()).search);
    const body = await expectDeliveryPageResponse(response, asked);
    await expect(tab(asked.status), 'the answered tab is pressed').toHaveAttribute('aria-pressed', 'true');
    await expect.poll(trackingNumbers, 'the cards show the API page in order')
      .toEqual(body.items.map((item) => item.trackingNumber));
    return body;
  };

  const ui = {
    main,
    heading: main.getByRole('heading', { level: 1, name: deliveryCopy.title, exact: true }),
    loading: main.getByRole('status').filter({ hasText: deliveryCopy.loading }),
    tab,
    cards,
    card,
    cardChip: (trackingNumber: string) => card(trackingNumber).locator('.chip'),
    /** The card's `tel:` link (its name is the mobile). */
    telLink: (trackingNumber: string) => card(trackingNumber).locator('a[href^="tel:"]'),
    products: (trackingNumber: string) => card(trackingNumber).locator('details'),
    productsSummary: (trackingNumber: string) => card(trackingNumber).locator('details > summary'),
    cash: (trackingNumber: string) => card(trackingNumber).getByText(new RegExp(deliveryCopy.cashLabel)),
    pickedUp: (trackingNumber: string) => card(trackingNumber)
      .getByRole('button', { name: deliveryCopy.pickedUp, exact: true }),
    notReady: (trackingNumber: string) => card(trackingNumber).getByText(deliveryCopy.notReady, { exact: true }),
    dialog,
    dialogHeading: dialog.getByRole('heading', { name: deliveryCopy.dialogTitle, exact: true }),
    dialogPickedUp: dialog.getByRole('button', { name: deliveryCopy.pickedUp, exact: true }),
    dialogBack: dialog.getByRole('button', { name: deliveryCopy.back, exact: true }),
    done: polite.filter({ hasText: deliveryCopy.done }),
    changed: polite.filter({ hasText: deliveryCopy.changed }),
    notAssigned: polite.filter({ hasText: deliveryCopy.notAssigned }),
    empty: (status: DeliveryStatus) => main.getByText(deliveryCopy.empty[status], { exact: true }),
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: deliveryCopy.retry, exact: true }),
    trackingNumbers,
    load,
    settle,
    /** Loads `/delivery` (To deliver, page 0) once the network is idle. */
    open: () => load(() => settledGoto(page, dispatchRoutes.deliveryPage)),
    /** Follows **My deliveries** from `/account` (the page must be there). */
    openFromAccount: async (): Promise<DeliveryPage> => {
      await expect(page).toHaveURL('/account');
      const body = await load(() => page.getByRole('link', { name: deliveryCopy.accountLink, exact: true }).click());
      await expect(page).toHaveURL(dispatchRoutes.deliveryPage);
      return body;
    },
    /** Reloads once the network is idle (back to To deliver: the tab is component state). */
    reload: () => load(async () => {
      await page.waitForLoadState('networkidle');
      await page.reload();
    }),
    /** Presses a tab; its page 0 follows. */
    selectTab: (status: DeliveryStatus) => load(() => tab(status).click()),
  };
  return ui;
}
export type DeliveryUi = ReturnType<typeof deliveryUi>;

/**
 * Presses **Picked up** on the card of `trackingNumber`, checks the dialog (title, Tracking Number line) and presses
 * its **Picked up**. Waits for the pickup answer and then for the list reload every pickup outcome causes (§8), so a
 * later reload or tab press never races that reload. Returns the pickup answer (not checked, so a `404` or `409` can
 * be asserted).
 */
export async function pickUpInPage(page: Page, trackingNumber: string): Promise<Response> {
  const ui = deliveryUi(page);
  await ui.pickedUp(trackingNumber).click();
  await expect(ui.dialogHeading).toBeVisible();
  await expect(ui.dialog).toContainText(deliveryCopy.dialogBody(trackingNumber));
  const answered = pickupResponseWhere(page);
  const relisted = deliveryOrdersResponseWhere(page);
  await ui.dialogPickedUp.click();
  const answer = await answered;
  await relisted;
  return answer;
}
