import { expect, type APIRequest, type APIRequestContext, type APIResponse, type Locator, type Page, type Response }
  from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { createCategory, token, type ApiActor } from './catalogSupport';
import { seedCartProduct } from './cartSupport';
import {
  moneyPattern, placeAccountOrderThroughApi, placeGuestOrderThroughApi, syntheticRecipient, trackingNumberPattern,
} from './checkoutSupport';
import { word } from './searchSupport';
import {
  expectStaffJson, staffOrderStatuses, staffOrdersApi, staffOrdersCopy, type StaffOrderStatus,
} from './staffOrdersSupport';
import { lowerUuid } from './storefrontSupport';
import type { Customer } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 44 (find all guest Orders by mobile and Tracking Number) end-to-end helpers: the test-owned contract of the
 * implementation plan §3–4 and §5 T3, pure checks of a search page, an API client, the request matchers for `holdNext`
 * and the page object of `/staff/guest-orders`. Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: assertion and error messages name the step or the key, never a value. Comparisons of recipients and mobiles
 * are boolean; Playwright's own locator failures may still show synthetic values.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The API route (plan D1) and the page (plan §5 T3); neither carries a filter value (D11). */
export const guestOrderRoutes = {
  search: '/api/staff/guest-orders/search',
  page: '/staff/guest-orders',
} as const;

/** The fixed page size (plan D8). */
export const guestOrdersPageSize = 20;

/** The page keys and, sorted, the exact keys of one item (plan D7). */
export const guestPageKeys = ['items', 'page', 'size', 'totalItems'];
export const guestItemKeys = ['id', 'mobile', 'placedAt', 'recipientName', 'status', 'total', 'trackingNumber'];

/** Keys that never leave the server in a search answer, at any depth (plan D7). */
export const forbiddenGuestKeys = [
  'guestBindingHash', 'guestPasswordVerifier', 'guestCredentialVersion', 'placementId', 'requestFingerprint', 'email',
  'username', 'customerUserId', 'addresses',
];

/**
 * The English strings of the page (`staffGuestOrders`, design `staff-guest-orders.html`) as the specs read them. The
 * notes carry the straight apostrophe; specs match them with `copyText`, which also accepts the typographic one. The
 * table columns are Tracking Number (link and placed time), Recipient, Checkout mobile, Status and Total.
 */
export const guestOrdersCopy = {
  /** The `/staff` link and the page heading. */
  link: 'Guest orders',
  title: 'Guest orders',
  mobileLabel: 'Checkout mobile',
  trackingLabel: 'Tracking Number',
  filter: 'Filter',
  clear: 'Clear',
  notProof: 'Finding an order doesn\'t prove the caller owns it.',
  noAccountOrders: 'Account orders are never listed here.',
  empty: 'No guest orders match.',
  retry: 'Try again',
  columns: ['Tracking Number', 'Recipient', 'Checkout mobile', 'Status', 'Total'],
  /** The inline errors under the two inputs (plan D12). */
  mobileError: 'Enter a valid mobile number.',
  trackingError: 'Enter a valid Tracking Number.',
  status: staffOrdersCopy.status,
  showing: staffOrdersCopy.showing,
  previous: staffOrdersCopy.previous,
  next: staffOrdersCopy.next,
} as const;

export type GuestItem = {
  id: string; trackingNumber: string; placedAt: string; recipientName: string; mobile: string;
  status: StaffOrderStatus; total: string;
};
export type GuestPage = { items: GuestItem[]; page: number; size: number; totalItems: number };

/** A search body: filters and page are optional, and an API test may send anything else, so values are loose. */
export type GuestSearchBody = Record<string, unknown>;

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

/** A mobile as the form shows it: `+880 ` + digits 2–5 + `-` + the rest (`01711000000` → `+880 1711-000000`). */
export function formatMobile(mobile: string): string {
  if (!/^[0-9]{11}$/.test(mobile)) throw new Error('formatMobile accepts only an 11-digit mobile');
  return `+880 ${mobile.slice(1, 5)}-${mobile.slice(5)}`;
}

/**
 * Asserts a search body of plan §4 and returns it typed: exact keys, `page`, `size: 20`, the item count a consistent
 * count and page give (`min(20, totalItems − page × 20)`, so a page past the end is empty), each item with exact keys,
 * a lower-case UUID, a Tracking Number, a UTC instant, a known status, an 11-digit mobile, a recipient of 1–100
 * characters and a money total; newest first (`placedAt` as time, ids descending on equal strings). When `mobile` or
 * `trackingNumber` is given every item has it. No forbidden key at any depth. Pure.
 */
export function expectGuestPage(body: unknown,
  options: { page: number; mobile?: string; trackingNumber?: string }): GuestPage {
  expectKeys(body, guestPageKeys, 'guest page');
  const view = body as GuestPage;
  expect(view.page, 'page').toBe(options.page);
  expect(view.size, 'size').toBe(guestOrdersPageSize);
  expect(Number.isInteger(view.totalItems) && view.totalItems >= 0, 'totalItems').toBe(true);
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  const expectedCount = Math.max(0, Math.min(guestOrdersPageSize, view.totalItems - view.page * guestOrdersPageSize));
  expect(view.items.length, 'the item count of this page of totalItems').toBe(expectedCount);
  for (const [index, item] of view.items.entries()) {
    expectKeys(item, guestItemKeys, `item ${index}`);
    expect(lowerUuid.test(item.id), `item ${index} id is a lower-case UUID`).toBe(true);
    expect(trackingNumberPattern.test(item.trackingNumber), `item ${index} Tracking Number format`).toBe(true);
    expect(typeof item.placedAt === 'string' && item.placedAt.length <= 40 && /Z$/.test(item.placedAt)
      && !Number.isNaN(Date.parse(item.placedAt)), `item ${index} placedAt is a UTC instant`).toBe(true);
    expect(typeof item.recipientName === 'string' && item.recipientName.length >= 1 && item.recipientName.length <= 100,
      `item ${index} recipientName`).toBe(true);
    expect(typeof item.mobile === 'string' && /^[0-9]{11}$/.test(item.mobile), `item ${index} mobile`).toBe(true);
    expect(staffOrderStatuses.includes(item.status), `item ${index} status`).toBe(true);
    expect(moneyPattern.test(item.total), `item ${index} total is a money string`).toBe(true);
    if (options.mobile !== undefined) expect(item.mobile === options.mobile, `item ${index} has the filtered mobile`).toBe(true);
    if (options.trackingNumber !== undefined) {
      expect(item.trackingNumber === options.trackingNumber, `item ${index} has the filtered Tracking Number`).toBe(true);
    }
    if (index === 0) continue;
    const previous = view.items[index - 1];
    expect(Date.parse(previous.placedAt) >= Date.parse(item.placedAt), `item ${index} follows item ${index - 1}`).toBe(true);
    if (previous.placedAt === item.placedAt) {
      expect(previous.id > item.id, `equal placedAt: item ${index} id order`).toBe(true);
    }
  }
  const found = keysDeep(body).filter((key) => forbiddenGuestKeys.includes(key));
  expect(found, 'no internal Order, profile or guest credential field').toEqual([]);
  return view;
}

/**
 * A `200` search answer that passes `expectGuestPage`: private (`no-store`, a request id, no cookie but the cleared
 * `XSRF-TOKEN`, through `expectStaffJson`) and with no password verifier anywhere in its text.
 */
export async function expectGuestResponse(response: APIResponse | Response,
  options: { page: number; mobile?: string; trackingNumber?: string }): Promise<GuestPage> {
  const page = expectGuestPage(await expectStaffJson(response), options);
  expect((await response.text()).includes('$argon2id'), 'no password verifier in the answer').toBe(false);
  return page;
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/**
 * `POST /api/staff/guest-orders/search` over `request`, as a caller holding `token` (`null`: no Authorization header).
 * An object body is sent as its JSON and a string exactly as written, so a malformed case stays malformed; a
 * `contentType` of `null` sends no Content-Type. Returns the raw response.
 */
export function searchGuestOrders(request: Pick<APIRequestContext, 'post'>, token: string | null,
  body: GuestSearchBody | string, contentType: string | null = 'application/json'): Promise<APIResponse> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (contentType !== null) headers['Content-Type'] = contentType;
  return request.post(`${apiUrl}${guestOrderRoutes.search}`, {
    headers, data: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** The search over `session` (its Bearer, refreshed when old), or over an explicit `token` (`null`: none). */
export function guestOrdersApi(session: ApiSession) {
  return {
    search: (body: GuestSearchBody | string, options: { contentType?: string | null; token?: string | null } = {}) => {
      const contentType = options.contentType === undefined ? 'application/json' : options.contentType;
      return session.call('POST', guestOrderRoutes.search, {
        data: typeof body === 'string' ? body : JSON.stringify(body),
        headers: contentType === null ? {} : { 'Content-Type': contentType },
        ...(options.token === undefined ? {} : { token: options.token }),
      });
    },
  };
}

/** The `version` that Ticket 34's `confirm` needs, read from the staff detail of `orderId`. */
export async function staffDetailVersion(session: ApiSession, orderId: string): Promise<number> {
  const body = await expectStaffJson(await staffOrdersApi(session).detail(orderId));
  const version = isObject(body) ? body.version : undefined;
  expect(typeof version === 'number' && Number.isInteger(version) && version >= 0, 'the detail has a version').toBe(true);
  return version as number;
}

/** One active, priced Medicine for a spec's Orders (a fresh Category, so no other test's search finds it). */
export async function seedGuestOrdersProduct(admin: ApiActor) {
  const category = await createCategory(admin, `Guest lookup ${token()}`);
  return seedCartProduct(admin, category.id, `${word()} lookup`, '23.00');
}

/** A guest Order of one unit of `product` with the checkout `mobile`, placed through the real checkout. */
export function placeGuestOrder(playwright: { request: APIRequest }, product: { id: string }, mobile: string) {
  return placeGuestOrderThroughApi(playwright, [{ productId: product.id, quantity: 1 }], syntheticRecipient({ mobile }));
}

/** An account Order of one unit of `product` by `customer` with the delivery `mobile`; returns its Tracking Number. */
export async function placeAccountOrder(api: APIRequestContext, customer: Customer, product: { id: string },
  mobile: string): Promise<string> {
  const placed = await placeAccountOrderThroughApi(api, customer, [{ productId: product.id, quantity: 1 }],
    syntheticRecipient({ mobile }));
  return placed.order.trackingNumber;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

/** `POST /api/staff/guest-orders/search` on the API origin, for `holdNext` and the waiters. */
export const isGuestSearchRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && url.pathname === guestOrderRoutes.search;

const responseWait = { timeout: 30_000 };

/** The next answered (not `401`) search response of the page; start it before the action. */
export function guestSearchResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isGuestSearchRequest(new URL(response.url()), response.request().method()), responseWait);
}

/** The body the page sent: only `mobile` (11 digits), `trackingNumber` (canonical) and `page`, no empty filter. */
export type SentSearch = { mobile?: string; trackingNumber?: string; page?: number };

/** Asserts the body of a search request the page sent and returns it. Pure. */
export function expectSearchRequestBody(text: string | null): SentSearch {
  expect(text !== null, 'the search request has a body').toBe(true);
  const body = JSON.parse(text!) as unknown;
  expect(isObject(body), 'the body is a JSON object').toBe(true);
  const sent = body as Record<string, unknown>;
  expect(Object.keys(sent).every((key) => ['mobile', 'trackingNumber', 'page'].includes(key)),
    'only the mobile, trackingNumber and page keys').toBe(true);
  if ('mobile' in sent) expect(typeof sent.mobile === 'string' && /^[0-9]{11}$/.test(sent.mobile), 'a normalized mobile').toBe(true);
  if ('trackingNumber' in sent) {
    expect(typeof sent.trackingNumber === 'string' && trackingNumberPattern.test(sent.trackingNumber),
      'a canonical Tracking Number').toBe(true);
  }
  if ('page' in sent) expect(Number.isInteger(sent.page) && (sent.page as number) >= 0, 'a page number').toBe(true);
  return sent as SentSearch;
}

/** The bodies of every search request the page sends from now on, in order. */
export function recordSearchRequests(page: Page): string[] {
  const bodies: string[] = [];
  page.on('request', (request) => {
    if (isGuestSearchRequest(new URL(request.url()), request.method())) bodies.push(request.postData() ?? '');
  });
  return bodies;
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** The `/staff` **Guest orders** link (after **Orders**, Admin and Moderator). */
export function guestOrdersLink(page: Page): Locator {
  return page.getByRole('link', { name: guestOrdersCopy.link, exact: true });
}

/**
 * `/staff/guest-orders` locators and loaders (plan §5 T3; design `staff-guest-orders.html`). The loaders wait for the
 * search answer an action causes, check the request's own body with `expectSearchRequestBody` and the answer with
 * `expectGuestPage` for that filter and page, and then wait until the table lists exactly that page's Tracking Numbers in
 * order, so every UI page is compared with the API page it showed. Cells are read by the fixed column order:
 * Tracking Number, Recipient, Checkout mobile, Status, Total.
 */
export function guestOrdersUi(page: Page) {
  const main = page.getByRole('main');
  const table = main.getByRole('table');
  const mobile = main.getByLabel(guestOrdersCopy.mobileLabel, { exact: true });
  const tracking = main.getByLabel(guestOrdersCopy.trackingLabel, { exact: true });
  const filter = main.getByRole('button', { name: guestOrdersCopy.filter, exact: true });
  const clear = main.getByRole('button', { name: guestOrdersCopy.clear, exact: true });
  const rowLink = (trackingNumber: string) => table.getByRole('link', { name: trackingNumber, exact: true });
  // `has` is resolved inside each row, so the inner locator starts at the page, not at the table.
  const row = (trackingNumber: string) => table.getByRole('row')
    .filter({ has: page.getByRole('link', { name: trackingNumber, exact: true }) });
  const cell = (trackingNumber: string, column: number) => row(trackingNumber).locator(':scope > td, :scope > th')
    .nth(column);
  const range = main.getByText(/^Showing \d+–\d+ of \d+$/);
  const previous = main.getByRole('button', { name: guestOrdersCopy.previous, exact: true });
  const next = main.getByRole('button', { name: guestOrdersCopy.next, exact: true });
  const trackingNumbers = async (): Promise<string[]> =>
    (await table.locator('tbody').getByRole('link').allInnerTexts()).map((text) => text.trim());
  const focused = (control: Locator) => control.evaluate((element) => element === document.activeElement);

  /** Runs `action`, then checks the search answer it caused and waits for the table to show exactly that page. */
  const load = async (action: () => Promise<unknown>): Promise<GuestPage> => {
    const answered = guestSearchResponseWhere(page);
    await action();
    const response = await answered;
    const asked = expectSearchRequestBody(response.request().postData());
    const body = await expectGuestResponse(response,
      { page: asked.page ?? 0, mobile: asked.mobile, trackingNumber: asked.trackingNumber });
    const expected = body.items.map((item) => item.trackingNumber);
    await expect.poll(trackingNumbers, 'the table lists the API page in order').toEqual(expected);
    return body;
  };

  const ui = {
    main,
    heading: main.getByRole('heading', { level: 1, name: guestOrdersCopy.title, exact: true }),
    mobile,
    tracking,
    filter,
    clear,
    table,
    caption: table.locator('caption'),
    columnHeaders: table.getByRole('columnheader'),
    rows: table.locator('tbody tr'),
    row,
    rowLink,
    recipientCell: (trackingNumber: string) => cell(trackingNumber, 1),
    mobileCell: (trackingNumber: string) => cell(trackingNumber, 2),
    statusCell: (trackingNumber: string) => cell(trackingNumber, 3),
    totalCell: (trackingNumber: string) => cell(trackingNumber, 4),
    notProof: main.getByText(/Finding an order doesn['’]t prove the caller owns it\./),
    noAccountOrders: main.getByText(guestOrdersCopy.noAccountOrders, { exact: true }),
    empty: main.getByText(guestOrdersCopy.empty, { exact: true }),
    range,
    previous,
    next,
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: guestOrdersCopy.retry, exact: true }),
    mobileError: main.getByText(guestOrdersCopy.mobileError, { exact: true }),
    trackingError: main.getByText(guestOrdersCopy.trackingError, { exact: true }),
    /** The results count in an `aria-live` region. */
    liveCount: main.locator('[aria-live]').filter({ hasText: /Showing \d+–\d+ of \d+/ }),
    trackingNumbers,
    load,
    /** Loads `/staff/guest-orders` (the unfiltered page 1). */
    open: () => load(() => page.goto(guestOrderRoutes.page)),
    /** Reloads the page (back to the unfiltered page 1: filters and page are component state). */
    reload: () => load(() => page.reload()),
    /** Types the filters (an omitted one is emptied) and presses **Filter**. */
    filterBy: (filters: { mobile?: string; trackingNumber?: string }) => load(async () => {
      await mobile.fill(filters.mobile ?? '');
      await tracking.fill(filters.trackingNumber ?? '');
      await filter.click();
    }),
    clearFilters: () => load(() => clear.click()),
    nextPage: () => load(() => next.click()),
    previousPage: () => load(() => previous.click()),
    /** Whether focus is on **Previous** or **Next** (`usePagerFocus` keeps it on the pager after a page change). */
    pagerFocused: async () => await focused(previous) || await focused(next),
  };
  return ui;
}
export type GuestOrdersUi = ReturnType<typeof guestOrdersUi>;
