import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { expect, type APIRequestContext, type APIResponse, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { QuoteRequestLine } from './cartSupport';
import {
  checkoutRoutes, moneyPattern, placeAccountOrderThroughApi, storedOrders, syntheticRecipient, trackingNumberPattern,
  type PlacementBody, type Recipient, type StoredOrder,
} from './checkoutSupport';
import { expectError, type ProfileApi } from './profileSupport';
import { copyPattern, lowerUuid } from './storefrontSupport';
import type { Customer } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 33 (signed-in Order history and Order details) end-to-end helpers: the test-owned contract of plan §4 and
 * §7, a history client over a given `ProfileApi`, the Order snapshot used for immutability, fixtures, request matchers
 * for `holdNext` and the page objects of `/account/orders` and `/account/orders/{id}`. Independent of production code,
 * so a drift fails here. Not a spec.
 *
 * Privacy: assertion messages name the step or the key, never the value. Comparisons of Order ids, recipients,
 * contacts, lines, stored snapshots and response bodies are boolean (`expectSame`), so a failure prints no value;
 * Playwright's own locator and URL failures and Tracking Number list diffs may still show synthetic values.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The API routes (plan §4.1) and the pages (plan §7.1); the detail paths carry the Order UUID, never a Tracking Number. */
export const orderHistoryRoutes = {
  list: '/api/user/me/orders',
  detail: (orderId: string) => `/api/user/me/orders/${orderId}`,
  listPage: '/account/orders',
  detailPage: (orderId: string) => `/account/orders/${orderId}`,
} as const;

/** The fixed page size (D5). */
export const historyPageSize = 20;

/** The English `orders` strings of plan §7.5 as the specs read them; `account.orders` and `checkout.myOrders` too. */
export const orderHistoryCopy = {
  title: 'My orders',
  loading: 'Loading your orders…',
  emptyTitle: 'No orders yet',
  startShopping: 'Start shopping',
  colOrder: 'Order',
  colStatus: 'Status',
  colTotal: 'Total',
  previous: 'Previous',
  next: 'Next',
  pageStatus: (page: number, pages: number) => `Page ${page} of ${pages}`,
  statusPlaced: 'Placed',
  /** `orders.status.CONFIRMED` (Ticket 34 D15). */
  statusConfirmed: 'Confirmed',
  /** `orders.status.CANCELLED` (Ticket 37 owner OQ4: customers see "Cancelled" only, never the reason or reviewer). */
  statusCancelled: 'Cancelled',
  /** `orders.status.READY_FOR_DELIVERY` and `.OUT_FOR_DELIVERY` (Ticket 40 D20: status text only, no assignee). */
  statusReady: 'Ready for delivery',
  statusOut: 'Out for delivery',
  /** `orders.status.DELIVERED`, `.FAILED_DELIVERY` (warn chip) and `.RETURNED` (Ticket 41 D20, OD7: status text only, never the note). */
  statusDelivered: 'Delivered',
  statusFailed: 'Delivery attempt failed',
  statusReturned: 'Returned',
  detailTitle: 'Order details',
  backToOrders: 'My orders',
  cashOnDelivery: 'Cash on Delivery',
  placedLine: (date: string) => `${date} · Cash on Delivery`,
  lineMeta: (saleUnit: string, quantity: number, unitPrice: string) => `${saleUnit} · ${quantity} × ${unitPrice}`,
  delivery: 'Delivery',
  total: 'Total',
  deliveryAndHistory: 'Delivery and history',
  placedEvent: 'Placed',
  notFoundTitle: 'Order not found',
  notFound: 'We couldn\'t find this order.',
  retry: 'Try again',
  /** `account.orders`, the `/account` link, and `checkout.myOrders`, the account "Order placed" link. */
  accountLink: 'My orders',
} as const;

export const historyPageKeys = ['items', 'page', 'size', 'totalItems'];
export const historyItemKeys = ['id', 'placedAt', 'status', 'total', 'trackingNumber'];
/** Ticket 38 (§4.3) adds `cancellation` and Ticket 35 `payment`; customer projections carry no `version` (D5). */
export const orderDetailKeys = [
  'cancellation', 'delivery', 'id', 'lines', 'payment', 'paymentMethod', 'placedAt', 'status', 'summary', 'trackingNumber',
];
/** Ticket 39 (plan 4.3, C6): the customer and guest line gains `originalQuantity`, the summary `originalTotal`. */
export const detailLineKeys = ['lineTotal', 'name', 'originalQuantity', 'quantity', 'saleUnit', 'unitPrice'];
export const detailSummaryKeys = ['deliveryFee', 'items', 'originalTotal', 'saving', 'total'];
export const detailDeliveryKeys = ['addressLine', 'city', 'mobile', 'recipientName'];
/** Keys that never leave the server in a Customer projection (D6, D8), at any depth. */
export const forbiddenOrderKeys = [
  'actions', 'genericName', 'unitSaving', 'placementId', 'requestFingerprint', 'guestBindingHash', 'customerUserId',
  'pricedOn', 'itemType', 'itemId', 'mrp', 'sellingPrice', 'username', 'outbox',
];

/**
 * The fulfillment statuses a Customer projection may carry: `PLACED`, `CONFIRMED` since Ticket 34 (D15),
 * `CANCELLED` since Ticket 37 (a rejection cancels the Order) and `READY_FOR_DELIVERY`, `OUT_FOR_DELIVERY` since
 * Ticket 40 (D20, T33-PREREQ) and `FAILED_DELIVERY`, `DELIVERED`, `RETURNED` since Ticket 41 (D20).
 */
export const customerOrderStatuses = [
  'PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'DELIVERED', 'RETURNED', 'CANCELLED',
] as const;
export type CustomerOrderStatus = typeof customerOrderStatuses[number];

/** The customer chip text of `status` ("Placed", "Confirmed", "Ready for delivery", "Out for delivery", "Delivery attempt failed", "Delivered", "Returned" or "Cancelled"). */
export function customerStatusText(status: CustomerOrderStatus): string {
  return { PLACED: orderHistoryCopy.statusPlaced, CONFIRMED: orderHistoryCopy.statusConfirmed,
    READY_FOR_DELIVERY: orderHistoryCopy.statusReady, OUT_FOR_DELIVERY: orderHistoryCopy.statusOut,
    FAILED_DELIVERY: orderHistoryCopy.statusFailed, DELIVERED: orderHistoryCopy.statusDelivered,
    RETURNED: orderHistoryCopy.statusReturned, CANCELLED: orderHistoryCopy.statusCancelled }[status];
}

/**
 * Ticket 38 (D3, §4.3): what a customer may do about cancelling an Order now. Ticket 43 (D9) adds `REQUESTED`: a
 * Cancellation Request is open, so support is already working on the parcel.
 */
export const cancellationOptions = ['SELF_SERVICE', 'SUPPORT', 'REQUESTED', 'NONE'] as const;
export type CancellationOption = typeof cancellationOptions[number];

/**
 * The options `status` admits under some cutoff (Ticket 38 §5): Placed is always self-service; Confirmed and Ready
 * depend on the cutoff; Out and Failed are support only, or `REQUESTED` while a Cancellation Request is open (Ticket 43); Delivered, Returned and Cancelled offer nothing. Pure.
 */
export function cancellationOptionsFor(status: CustomerOrderStatus): readonly CancellationOption[] {
  if (status === 'PLACED') return ['SELF_SERVICE'];
  if (status === 'CONFIRMED' || status === 'READY_FOR_DELIVERY') return ['SELF_SERVICE', 'SUPPORT'];
  if (status === 'OUT_FOR_DELIVERY' || status === 'FAILED_DELIVERY') return ['SUPPORT', 'REQUESTED'];
  return ['NONE'];
}

export type HistoryItem = { id: string; trackingNumber: string; status: CustomerOrderStatus; placedAt: string; total: string };
export type HistoryPage = { items: HistoryItem[]; page: number; size: number; totalItems: number };
export type DetailLine = {
  name: string; saleUnit: string; quantity: number; originalQuantity: number; unitPrice: string; lineTotal: string;
};
export type OrderDetail = {
  id: string; trackingNumber: string; status: CustomerOrderStatus; cancellation: CancellationOption; paymentMethod: 'COD';
  placedAt: string; lines: DetailLine[];
  summary: { items: string; saving: string; deliveryFee: string; total: string; originalTotal: string };
  delivery: { recipientName: string; mobile: string; addressLine: string; city: string };
};

/** Deep equality asserted as a boolean, so a failure prints `what` and neither value. */
export function expectSame(actual: unknown, expected: unknown, what: string): void {
  expect(isDeepStrictEqual(actual, expected), what).toBe(true);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Every object key at any depth of `value`. */
function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)]);
}

function expectNoForbiddenKeys(body: unknown): void {
  const found = keysDeep(body).filter((key) => forbiddenOrderKeys.includes(key));
  expect(found, 'no internal Order field').toEqual([]);
}

function expectKeys(value: unknown, keys: string[], what: string): void {
  expect(isObject(value), `${what} is a JSON object`).toBe(true);
  expect(Object.keys(value as object).sort(), `${what} keys`).toEqual(keys);
}

function expectInstant(value: unknown, what: string): void {
  expect(typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value)), `${what} is an instant`)
    .toBe(true);
}

/**
 * Asserts a list body of plan §4.2 and returns it typed: exact keys, `page`, `size: 20`, at most 20 items, each with
 * exact keys, a lower-case UUID, a Tracking Number, `PLACED` or `CONFIRMED` (Ticket 34), an instant and a money total;
 * no internal key. Order: `placedAt` instants never increase, and where two raw `placedAt` strings are equal the ids
 * descend (`Instant.toString` prints 0, 3 or 6 fraction digits, so strings are never compared for time). Pure.
 */
export function expectHistoryPage(body: unknown, options: { page: number }): HistoryPage {
  expectKeys(body, historyPageKeys, 'history page');
  const view = body as HistoryPage;
  expect(view.page, 'page').toBe(options.page);
  expect(view.size, 'size').toBe(historyPageSize);
  expect(Number.isInteger(view.totalItems) && view.totalItems >= 0, 'totalItems').toBe(true);
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  expect(view.items.length, 'at most one page of items').toBeLessThanOrEqual(historyPageSize);
  for (const [index, item] of view.items.entries()) {
    expectKeys(item, historyItemKeys, `item ${index}`);
    expect(lowerUuid.test(item.id), `item ${index} id is a lower-case UUID`).toBe(true);
    expect(trackingNumberPattern.test(item.trackingNumber), `item ${index} Tracking Number format`).toBe(true);
    expect(customerOrderStatuses.includes(item.status), `item ${index} status is a customer status`).toBe(true);
    expectInstant(item.placedAt, `item ${index} placedAt`);
    expect(moneyPattern.test(item.total), `item ${index} total is a money string`).toBe(true);
    if (index === 0) continue;
    const previous = view.items[index - 1];
    expect(Date.parse(previous.placedAt) >= Date.parse(item.placedAt), `item ${index} is not newer than item ${index - 1}`)
      .toBe(true);
    if (previous.placedAt === item.placedAt) {
      expect(previous.id > item.id, `equal placedAt: item ${index - 1} id sorts after item ${index}`).toBe(true);
    }
  }
  expectNoForbiddenKeys(body);
  return view;
}

/**
 * Asserts a detail body of plan §4.3 against the database snapshot `stored` and returns it typed. `StoredOrder` holds
 * neither the Order id nor `placed_at`, so both come from the list item or the placement answer. Pure.
 */
/**
 * The figures an Order must show for `quantities` (Ticket 39 plan 3, D5): a line is its accepted `unitPrice` times the
 * quantity, the items total their sum, the saving is the sum of `unitSaving` times the quantity, and the total is the
 * items plus the kept delivery fee; `originalTotal` is the placed total. Computed from the accepted snapshot `stored`,
 * never from the Product's current price. Pure.
 */
export type RevisedFigures = {
  lineTotals: string[]; originalLineTotals: string[]; items: string; saving: string; deliveryFee: string; total: string;
  originalTotal: string;
};
export function revisedFigures(stored: StoredOrder, quantities: number[]): RevisedFigures {
  const minorOf = (money: string): bigint => BigInt(money.replace('.', ''));
  const moneyString = (units: bigint): string => `${units / 100n}.${String(units % 100n).padStart(2, '0')}`;
  expect(quantities.length, 'one quantity per stored line').toBe(stored.lines.length);
  if (stored.lines.every((line, index) => line.quantity === quantities[index])) {
    // As placed: the stored figures themselves (the accepted snapshot is the oracle for an Order never revised).
    return {
      lineTotals: stored.lines.map((line) => line.lineTotal), originalLineTotals: stored.lines.map((line) => line.lineTotal),
      items: stored.itemsTotal, saving: stored.savingTotal, deliveryFee: stored.deliveryFee, total: stored.originalTotal,
      originalTotal: stored.originalTotal,
    };
  }
  let items = 0n;
  let saving = 0n;
  const lineTotals: string[] = [];
  for (const [index, line] of stored.lines.entries()) {
    const quantity = BigInt(quantities[index]);
    const total = minorOf(line.unitPrice) * quantity;
    lineTotals.push(moneyString(total));
    items += total;
    saving += minorOf(line.unitSaving) * quantity;
  }
  return {
    lineTotals, originalLineTotals: stored.lines.map((line) => line.lineTotal), items: moneyString(items),
    saving: moneyString(saving), deliveryFee: stored.deliveryFee,
    total: moneyString(items + minorOf(stored.deliveryFee)), originalTotal: stored.originalTotal,
  };
}

export function expectOrderDetail(body: unknown, stored: StoredOrder,
  options: { id: string; placedAt: string; cancellation?: CancellationOption; quantities?: number[] }): OrderDetail {
  expectKeys(body, orderDetailKeys, 'Order detail');
  const detail = body as OrderDetail;
  expect(detail.id === options.id, 'id').toBe(true);
  expect(detail.trackingNumber === stored.trackingNumber, 'the stored Tracking Number').toBe(true);
  expect(detail.status, 'status').toBe(stored.status);
  // Ticket 38 (§5): an option the status admits under some cutoff; the exact cell when the caller knows the cutoff.
  expect(cancellationOptionsFor(detail.status).includes(detail.cancellation), 'cancellation fits the status').toBe(true);
  if (options.cancellation !== undefined) expect(detail.cancellation, 'cancellation').toBe(options.cancellation);
  expect(detail.paymentMethod, 'paymentMethod').toBe(stored.paymentMethod);
  expect(detail.placedAt, 'placedAt').toBe(options.placedAt);
  expect(Array.isArray(detail.lines), 'lines is an array').toBe(true);
  expect(detail.lines.length, 'one line per stored line').toBe(stored.lines.length);
  const figures = revisedFigures(stored, options.quantities ?? stored.lines.map((line) => line.quantity));
  for (const [index, line] of detail.lines.entries()) {
    expectKeys(line, detailLineKeys, `line ${index}`);
    const snapshot = stored.lines[index];
    expectSame(line, {
      name: snapshot.name, saleUnit: snapshot.saleUnit, quantity: options.quantities?.[index] ?? snapshot.quantity,
      originalQuantity: snapshot.quantity, unitPrice: snapshot.unitPrice, lineTotal: figures.lineTotals[index],
    }, `line ${index} is the stored snapshot at the current quantity`);
  }
  expectKeys(detail.summary, detailSummaryKeys, 'summary');
  expect(detail.summary, 'summary is the revised totals').toEqual({
    items: figures.items, saving: figures.saving, deliveryFee: figures.deliveryFee, total: figures.total,
    originalTotal: figures.originalTotal,
  });
  expectKeys(detail.delivery, detailDeliveryKeys, 'delivery');
  expectSame(detail.delivery, {
    recipientName: stored.recipientName, mobile: stored.mobile, addressLine: stored.addressLine, city: stored.city,
  }, 'delivery is the stored snapshot');
  expectNoForbiddenKeys(body);
  return detail;
}

/** A `200` history answer: `no-store`, a request id, no cookie; returns the parsed body (unchecked). */
async function expectPrivateJson(response: APIResponse | Response): Promise<unknown> {
  expect(response.status(), 'history read status').toBe(200);
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(headers['set-cookie'], 'a history read sets no cookie').toBeUndefined();
  return JSON.parse(await response.text()) as unknown;
}

/** A `200` list response that passes `expectHistoryPage`. */
export async function expectHistoryResponse(response: APIResponse | Response, options: { page: number }): Promise<HistoryPage> {
  return expectHistoryPage(await expectPrivateJson(response), options);
}

/** A `200` detail response that passes `expectOrderDetail`. */
export async function expectDetailResponse(response: APIResponse | Response, stored: StoredOrder,
  options: { id: string; placedAt: string; cancellation?: CancellationOption; quantities?: number[] }): Promise<OrderDetail> {
  return expectOrderDetail(await expectPrivateJson(response), stored, options);
}

/**
 * Every response is the bounded `404 NOT_FOUND` envelope with `no-store`, the bodies are equal apart from `requestId`,
 * and no response text holds any value of `absent`.
 */
export async function expectSameNotFound(responses: APIResponse[], absent: string[]): Promise<void> {
  expect(responses.length, 'responses to compare').toBeGreaterThan(0);
  const bodies: Record<string, unknown>[] = [];
  for (const [index, response] of responses.entries()) {
    const text = await response.text();
    for (const [position, value] of absent.entries()) {
      expect(text.includes(value), `response ${index} holds no private value ${position}`).toBe(false);
    }
    // A fixed message first: `expectError` prints the body when the status differs.
    expect(response.status(), `response ${index} status`).toBe(404);
    const rest: Record<string, unknown> = { ...await expectError(response, 404, 'NOT_FOUND') };
    delete rest.requestId;
    bodies.push(rest);
  }
  for (const [index, body] of bodies.entries()) expect(body, `404 ${index} equals the first apart from requestId`).toEqual(bodies[0]);
}

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

export type OrderSnapshot = Omit<StoredOrder, 'outbox'>;

/**
 * The stored Orders of `trackingNumbers` without their outbox count: Ticket 26 processes outbox rows, so Order
 * immutability is compared on this snapshot, never on `orderRowFingerprint`.
 */
export function orderSnapshot(trackingNumbers: string[]): OrderSnapshot[] {
  return storedOrders({ trackingNumbers }).map((order) => {
    const snapshot: Partial<StoredOrder> = { ...order };
    delete snapshot.outbox;
    return snapshot as OrderSnapshot;
  });
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/**
 * The history routes over `auth`'s Bearer headers. A contact change revokes the User's other sessions, so a spec passes
 * the `ProfileApi` that saved rather than building a second one. Every method returns the raw response; `raw` may
 * override a header (a malformed Bearer, for example).
 */
export function historyApi(auth: ProfileApi) {
  const raw = async (pathAndQuery: string, headers: Record<string, string> = {}): Promise<APIResponse> =>
    auth.api.get(`${apiUrl}${pathAndQuery}`, { headers: await auth.headers(headers) });
  return {
    raw,
    list: (query = '') => raw(`${orderHistoryRoutes.list}${query}`),
    detail: (orderId: string) => raw(orderHistoryRoutes.detail(orderId)),
  };
}
export type HistoryApi = ReturnType<typeof historyApi>;

/**
 * One raw account placement (`POST /api/user/me/orders`) with `auth`'s headers: no cart seed and no status check, so a
 * spec can see a refusal (`409 ACCOUNT_CLOSING`).
 */
export async function rawAccountPlacement(http: APIRequestContext, auth: ProfileApi, lines: QuoteRequestLine[],
  address: Recipient, expectedTotal: string): Promise<APIResponse> {
  return http.post(`${apiUrl}${checkoutRoutes.accountOrders}`, {
    headers: await auth.headers({ 'Content-Type': 'application/json' }),
    data: JSON.stringify({
      placementId: randomUUID(), paymentMethod: 'COD', lines, address, expectedTotal,
    } satisfies PlacementBody),
  });
}

/**
 * Places `count` account Orders of one `product` (quantity 1, a typed synthetic recipient each) for `customer` through
 * the real API, one after another. Returns their Tracking Numbers newest first. Each placement signs in twice.
 */
export async function seedAccountOrders(http: APIRequestContext, customer: Customer, count: number,
  product: { id: string }): Promise<string[]> {
  const trackingNumbers: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const answer = await placeAccountOrderThroughApi(http, customer, [{ productId: product.id, quantity: 1 }],
      syntheticRecipient());
    trackingNumbers.push(answer.order.trackingNumber);
  }
  return trackingNumbers.reverse();
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const detailPath = /^\/api\/user\/me\/orders\/[^/]+$/;

/** `GET /api/user/me/orders` (any query) on the API origin, for `holdNext`. */
export const isHistoryRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === orderHistoryRoutes.list;
/** `GET /api/user/me/orders/{id}` on the API origin, for `holdNext`. */
export const isDetailRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && detailPath.test(url.pathname);

const responseWait = { timeout: 30_000 };

/** The next answered (not `401`) list response of the page; start it before the action. */
export function historyResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isHistoryRequest(new URL(response.url()), response.request().method()), responseWait);
}

/** The next answered (not `401`) detail response of the page; start it before the action. */
export function detailResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isDetailRequest(new URL(response.url()), response.request().method()), responseWait);
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** The `/account` page's **My orders** link (plan §7.4). */
export function accountOrdersLink(page: Page) {
  return page.getByRole('main').getByRole('link', { name: orderHistoryCopy.accountLink, exact: true });
}

/**
 * Opens **My orders** from `/account` (loading `/account` first when elsewhere) and returns the first answered list
 * response of the new page.
 */
export async function openOrdersFromAccount(page: Page): Promise<Response> {
  if (new URL(page.url()).pathname !== '/account') await page.goto('/account');
  const answered = historyResponseWhere(page);
  await accountOrdersLink(page).click();
  await expect(page).toHaveURL(orderHistoryRoutes.listPage);
  return answered;
}

/** `/account/orders` locators (plan §7.2; design `account-orders.html`). */
export function historyUi(page: Page) {
  const main = page.getByRole('main');
  const table = main.getByRole('table');
  const row = (trackingNumber: string) => table.getByRole('row')
    .filter({ has: page.getByRole('link', { name: trackingNumber, exact: true }) });
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: orderHistoryCopy.title, exact: true }),
    table,
    caption: table.locator('caption'),
    columnHeaders: table.getByRole('columnheader'),
    /** The body rows (each holds one Tracking Number link). */
    rows: table.locator('tbody tr'),
    row,
    /** The row's Tracking Number link (`a.orders-link`). */
    rowLink: (trackingNumber: string) => row(trackingNumber).locator('a.orders-link'),
    chips: table.locator('.chip'),
    pager: main.locator('.pager'),
    previous: main.getByRole('button', { name: orderHistoryCopy.previous, exact: true }),
    next: main.getByRole('button', { name: orderHistoryCopy.next, exact: true }),
    pageStatus: main.getByText(/^Page \d+ of \d+$/),
    empty: main.getByRole('heading', { name: orderHistoryCopy.emptyTitle, exact: true }),
    startShopping: main.getByRole('link', { name: orderHistoryCopy.startShopping, exact: true }),
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: orderHistoryCopy.retry, exact: true }),
    loading: main.getByRole('status').filter({ hasText: orderHistoryCopy.loading }),
    /** The Tracking Numbers of the shown rows, in page order. */
    async trackingNumbers(): Promise<string[]> {
      return (await table.locator('tbody a.orders-link').allInnerTexts()).map((text) => text.trim());
    },
  };
}
export type HistoryUi = ReturnType<typeof historyUi>;

/** `/account/orders/{id}` locators (plan §7.3; design `order-detail.html`). */
export function detailUi(page: Page) {
  const main = page.getByRole('main');
  const disclosure = main.locator('details.order-more');
  return {
    main,
    heading: main.getByRole('heading', { level: 1 }),
    trackingHeading: (trackingNumber: string) => main.getByRole('heading', { level: 1, name: trackingNumber, exact: true }),
    dateLine: main.getByText(/ · Cash on Delivery$/),
    /**
     * The Order's status chip beside the h1, direct or inside Ticket 38's action row (Ticket 35's refund chip sits below
     * the products and is not matched).
     */
    chip: main.locator('.row-between:has(h1) .chip'),
    lines: main.locator('.line-item'),
    line: (name: string) => main.locator('.line-item').filter({ hasText: name }),
    totals: main.locator('.totals'),
    disclosure,
    disclosureSummary: disclosure.locator('summary'),
    placedTime: disclosure.locator('time'),
    /** The **My orders** link of the details (above the heading) and of the not-found view. */
    backLink: main.getByRole('link', { name: orderHistoryCopy.backToOrders, exact: true }),
    notFoundHeading: main.getByRole('heading', { level: 1, name: orderHistoryCopy.notFoundTitle, exact: true }),
    notFoundText: main.getByText(copyPattern(orderHistoryCopy.notFound)),
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: orderHistoryCopy.retry, exact: true }),
  };
}
export type DetailUi = ReturnType<typeof detailUi>;

/** Whether `text` (a URL, page text or response text) holds any of `values`. */
export function holdsAny(text: string, values: string[]): boolean {
  return values.some((value) => text.includes(value));
}
