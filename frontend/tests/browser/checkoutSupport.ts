import { randomUUID } from 'node:crypto';
import {
  expect, type APIRequest, type APIRequestContext, type Page, type Request, type Response, type Route,
} from '@playwright/test';
import { assertAwayFromDhakaPeriodStart, type AddressFields } from './addressSupport';
import type { ApiActor, Product } from './catalogSupport';
import {
  accountCartApi, cartApi, cartPath, quoteBody, seedCartProduct, waitForHydration, type QuoteRequestLine,
} from './cartSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft } from './discountSupport';
import { ProfileApi, syntheticFullName, syntheticMobile } from './profileSupport';
import { copyText, escaped, word } from './searchSupport';
import { taka } from './storefrontSupport';
import type { Customer } from './support';
import { apiUrl, checkedTarget, illustrativeDeliveryFee, psql } from './testApi';

/**
 * Ticket 25 (COD checkout) end-to-end helpers: the test-owned placement contract (plan §4), the `checkout` copy
 * (plan §7.2–7.4), placement storage, request matchers, network control, Order SQL readers, secret scans and the
 * `/checkout` locators. Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: a guest password, binding cookie, Tracking Number, recipient or request body never goes into a title, log
 * line, error message or URL built here. SQL readers return booleans for the verifier, never the verifier itself.
 */

/** Ticket 25's illustrative Delivery Fee; defined once in the leaf `testApi.ts` (import cycle, E2E plan). */
export { illustrativeDeliveryFee };

export const checkoutPath = '/checkout';
export const checkoutRoutes = {
  deliveryFee: '/api/checkout/delivery-fee',
  guestBinding: '/api/checkout/guest-binding',
  guestOrders: '/api/checkout/guest-orders',
  accountOrders: '/api/user/me/orders',
  /** Ticket 27 (A3): the guest initiation route (binding cookie + CSRF). */
  guestPaymentAttempts: '/api/checkout/guest-orders/payment-attempts',
  /** Ticket 27 (A3): the account initiation route (Bearer, CSRF-exempt). */
  accountPaymentAttempts: '/api/user/me/orders/payment-attempts',
} as const;
export const bindingCookieName = 'MW_GUEST_CHECKOUT';
export const placementStorageKey = 'mediwish.checkout';

export const trackingNumberPattern = /^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const guestPasswordPattern = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;
/** A canonical 2-decimal money string as the Order contracts send it. */
export const moneyPattern = /^[0-9]{1,11}\.[0-9]{2}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The English `checkout` namespace (plan §7.4) as the specs read it. Match strings with an apostrophe through
 * `copyText`. `placing` is pinned by the plan; the `itemsCount` wording is not, so specs match it loosely.
 */
export const checkoutCopy = {
  title: 'Checkout',
  signInPrompt: 'Have an account?',
  signIn: 'Sign in',
  delivery: 'Delivery',
  newAddress: 'New address',
  payment: 'Payment',
  cashOnDelivery: 'Cash on Delivery',
  /** Ticket 27 (A13): the second payment radio and its accessible description. */
  payOnline: 'Pay online',
  payOnlineMethods: 'bKash, Nagad, Rocket, card',
  name: 'Name',
  mobile: 'Mobile',
  address: 'Address',
  addressPlaceholder: 'House, road, area',
  city: 'City',
  deliveryFee: 'Delivery',
  total: 'Total',
  youSave: 'You save',
  placeOrder: 'Place order',
  placing: 'Placing order…',
  emptyUnavailable: 'Remove unavailable Products from your cart before checkout.',
  closing: 'This account is closing and can\'t place new orders.',
  changed: (total: string) => `Prices or availability changed. New total ${total}. Review and place your order again.`,
  failed: 'We couldn\'t confirm your order. Try again; it won\'t be placed twice.',
  retry: 'Try again',
  placed: 'Order placed',
  payOnDelivery: (total: string) => `Pay ${total} in cash on delivery.`,
  /** Ticket 27 (A13): the ONLINE "Order placed" line and its one primary button (`total` as `taka` shows it). */
  payOnlineNote: (total: string) => `Pay ${total} online to complete your order.`,
  payNow: (total: string) => `Pay ${total} online`,
  saveTheseTitle: 'Save these to track your order',
  shownOnce: 'The password is shown only once.',
  trackingNumber: 'Tracking Number',
  password: 'Password',
  copy: 'Copy',
  alreadyPlaced: (trackingNumber: string) => `Your order ${trackingNumber} was already placed.`,
  contactSupport: 'Contact Medi Wish support to get a new password.',
  cartEmptied: 'Your cart was emptied.',
  continueShopping: 'Continue shopping',
  viewCart: 'View cart',
  saveAddressPrompt: 'Save this address to your address book?',
  saveAddress: 'Save address',
  addressSaved: 'Address saved.',
  /** Ticket 32 (plan D12; design `checkout.html`): the optional guest email field, shown only when the option is on. */
  email: 'Email (optional)',
  emailHint: 'Only used if you ask us to email your password.',
  /** `addresses.fieldInvalid`, reused for the recipient fields (plan §7.2) and the Ticket 32 email field. */
  fieldInvalid: 'Check this field.',
  /** `errors.addressBookFull` (Ticket 12), shown by the save prompt. */
  addressBookFull: 'This address book is full. Remove an address to add another.',
  /** `addresses.changeNotice` (Ticket 12) with the book's allowance. */
  changeNotice: (allowance: { perWeek: number; perMonth: number; remainingThisWeek: number; remainingThisMonth: number }) =>
    `Adding or editing uses one change: ${allowance.perWeek} per week (Mon–Sun) and ${allowance.perMonth} per calendar`
    + ` month, Dhaka time. Removing is free. Left: ${allowance.remainingThisWeek} this week,`
    + ` ${allowance.remainingThisMonth} this month.`,
} as const;

/**
 * The `/cart` additions of plan §7.1 (`cart.delivery`, `cart.total`, `cart.checkout`; design `cart.html`). The text of
 * the Delivery failure line is not pinned, so specs check only that Delivery shows without the fee.
 */
export const cartCheckoutCopy = { delivery: 'Delivery', total: 'Total', checkout: 'Checkout' } as const;

// ───────────────────────────────────────────── Money ─────────────────────────────────────────────

function paisaOf(value: string): bigint {
  if (!moneyPattern.test(value)) throw new Error('A canonical money string is required');
  return BigInt(value.replace('.', ''));
}

/** `a + b` of two canonical money strings, exact in paisa. */
export function moneyPlus(a: string, b: string): string {
  const sum = (paisaOf(a) + paisaOf(b)).toString().padStart(3, '0');
  return `${sum.slice(0, -2)}.${sum.slice(-2)}`;
}

/** The checkout Total for an items total: items + the illustrative Delivery Fee. */
export function checkoutTotal(items: string, fee: string = illustrativeDeliveryFee): string {
  return moneyPlus(items, fee);
}

// ──────────────────────────────────────── Placement contract ────────────────────────────────────────

export type Recipient = { recipientName: string; mobile: string; addressLine: string; city: string };
/** A recipient with Ticket 32's optional guest checkout email (a top-level body key, never part of `address`). */
export type GuestRecipient = Recipient & { email?: string };
/** Ticket 27 (A1): the two accepted payment methods. */
export type PaymentMethod = 'COD' | 'ONLINE';
export type PlacementBody = {
  placementId: string;
  paymentMethod: PaymentMethod;
  lines: QuoteRequestLine[];
  address?: Recipient;
  savedAddressId?: string;
  expectedTotal: string;
  /** Ticket 32 (plan D3): guest route only; trimmed and lower-cased by the server. */
  email?: string;
};
export type OrderSummary = { items: string; saving: string; deliveryFee: string; total: string };
export type PlacedOrder = {
  trackingNumber: string;
  /** `PLACED`, or `CONFIRMED` on a replay after a Ticket 34 confirm (A1). */
  status: 'PLACED' | 'CONFIRMED';
  paymentMethod: PaymentMethod;
  placedAt: string;
  summary: OrderSummary;
};
export type PlacementAnswer = { order: PlacedOrder; replayed: boolean; guestPassword?: string; passwordEmail?: boolean };

const placementAnswerKeys = ['order', 'replayed'];
const placedOrderKeys = ['paymentMethod', 'placedAt', 'status', 'summary', 'trackingNumber'];
const orderSummaryKeys = ['deliveryFee', 'items', 'saving', 'total'];

/** What a placement check expects: the status, the route, and on a guest `201` optionally the Ticket 32 flag's value. */
export type PlacementExpectation = {
  status: 200 | 201; guest: boolean; passwordEmail?: boolean; method?: PaymentMethod; orderStatus?: PlacedOrder['status'];
};

/**
 * Asserts a success body of plan §4.3 and returns it typed: `201` new (`replayed: false`) or `200` replay
 * (`replayed: true`); `guestPassword` and Ticket 32's boolean `passwordEmail` (plan D5b) present exactly on a guest
 * `201`, `passwordEmail` equal to `options.passwordEmail` when given; Delivery Fee = the illustrative fee and
 * total = items + fee. Pure, so `tests/checkoutSupport.test.ts` covers it. Ticket 27: `method` is the expected
 * `paymentMethod` (default `COD`) and `orderStatus` the expected status (default `PLACED`; a replay may be `CONFIRMED`).
 */
export function expectPlacementBody(body: unknown, options: PlacementExpectation): PlacementAnswer {
  expect(body !== null && typeof body === 'object', 'a JSON object').toBe(true);
  const answer = body as PlacementAnswer;
  const withPassword = options.guest && options.status === 201;
  expect(Object.keys(answer).sort(), 'placement answer keys')
    .toEqual(withPassword ? [...placementAnswerKeys, 'guestPassword', 'passwordEmail'].sort() : placementAnswerKeys);
  expect(answer.replayed, 'replayed').toBe(options.status === 200);
  if (withPassword) {
    expect(guestPasswordPattern.test(String(answer.guestPassword)), 'guestPassword format').toBe(true);
    expect(typeof answer.passwordEmail, 'passwordEmail is a boolean').toBe('boolean');
    if (options.passwordEmail !== undefined) expect(answer.passwordEmail, 'passwordEmail').toBe(options.passwordEmail);
  }
  const order = answer.order;
  expect(Object.keys(order).sort(), 'order keys').toEqual(placedOrderKeys);
  expect(trackingNumberPattern.test(order.trackingNumber), 'trackingNumber format').toBe(true);
  expect(order.status).toBe(options.orderStatus ?? 'PLACED');
  expect(order.paymentMethod).toBe(options.method ?? 'COD');
  expect(Number.isNaN(Date.parse(order.placedAt)), 'placedAt is an instant').toBe(false);
  expect(Object.keys(order.summary).sort(), 'summary keys').toEqual(orderSummaryKeys);
  for (const key of orderSummaryKeys) {
    expect(moneyPattern.test(order.summary[key as keyof OrderSummary]), `summary.${key} is a money string`).toBe(true);
  }
  expect(order.summary.deliveryFee, 'the configured fee').toBe(illustrativeDeliveryFee);
  expect(order.summary.total, 'total = items + fee').toBe(moneyPlus(order.summary.items, order.summary.deliveryFee));
  return answer;
}

/** The parts of a page `Response` or an `APIResponse` the checks need. */
type AnyResponse = { status(): number; headers(): Record<string, string>; text(): Promise<string> };

function expectCorrelatedNoStore(response: AnyResponse): void {
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
}

/**
 * Asserts a placement success response: status, `no-store`, a request id, no cookie on the account route, the §4.3
 * body, and none of `absent` (recipient values, line ids) in the text. Returns the body.
 */
export async function expectPlacementResponse(response: AnyResponse,
  options: PlacementExpectation & { absent?: string[] }): Promise<PlacementAnswer> {
  expect(response.status(), 'placement status').toBe(options.status);
  expectCorrelatedNoStore(response);
  if (!options.guest) expect(response.headers()['set-cookie'], 'the account route sets no cookie').toBeUndefined();
  const text = await response.text();
  for (const [index, value] of (options.absent ?? []).entries()) {
    expect(text.includes(value), `request value ${index} is not in the response`).toBe(false);
  }
  const { status, guest, passwordEmail, method, orderStatus } = options;
  return expectPlacementBody(JSON.parse(text), { status, guest, passwordEmail, method, orderStatus });
}

/**
 * Asserts the bounded error envelope `{code,message,requestId}` with `no-store`; `409 PLACEMENT_CONFLICT` also carries
 * a `trackingNumber` of the fixed format. Returns the body.
 */
export async function expectCheckoutError(response: AnyResponse, status: number, code: string):
  Promise<{ code: string; message: string; requestId: string; trackingNumber?: string }> {
  expect(response.status(), `status for ${code}`).toBe(status);
  expectCorrelatedNoStore(response);
  const body = JSON.parse(await response.text()) as { code: string; message: string; requestId: string; trackingNumber?: string };
  const keys = code === 'PLACEMENT_CONFLICT' ? ['code', 'message', 'requestId', 'trackingNumber'] : ['code', 'message', 'requestId'];
  expect(Object.keys(body).sort()).toEqual(keys);
  expect(body.code).toBe(code);
  expect(body.requestId).toBe(response.headers()['x-request-id']);
  if (code === 'PLACEMENT_CONFLICT') expect(trackingNumberPattern.test(String(body.trackingNumber))).toBe(true);
  return body;
}

// ──────────────────────────────────────── Requests and network control ────────────────────────────────────────

/** The route path of a checkout API request (`checkoutRoutes` value), or `null`. */
export function checkoutRouteOf(url: string): string | null {
  if (!url.startsWith(apiUrl)) return null;
  const path = new URL(url).pathname;
  return (Object.values(checkoutRoutes) as string[]).includes(path) ? path : null;
}

export type CheckoutMatch = (request: Request) => boolean;

const checkoutRequest = (method: string, routes: string[]): CheckoutMatch => (request) => request.method() === method
  && routes.includes(checkoutRouteOf(request.url()) ?? '');
/** `POST` to either placement route (preflights excluded). */
export const isPlacementRequest = checkoutRequest('POST', [checkoutRoutes.guestOrders, checkoutRoutes.accountOrders]);
/** Ticket 27: `POST` to either initiation route (A3; preflights excluded). */
export const isInitiationRequest = checkoutRequest('POST',
  [checkoutRoutes.guestPaymentAttempts, checkoutRoutes.accountPaymentAttempts]);
/** `GET /api/checkout/delivery-fee`. */
export const isDeliveryFeeRequest = checkoutRequest('GET', [checkoutRoutes.deliveryFee]);
/** `POST /api/checkout/guest-binding`. */
export const isGuestBindingRequest = checkoutRequest('POST', [checkoutRoutes.guestBinding]);

/** The JSON body of a placement request, or `null`. */
export function placementBodyOf(request: Request): PlacementBody | null {
  return quoteBody(request) as PlacementBody | null;
}

/** Ticket 27 (A3): the exact initiation body; `attemptKey` is never printed. */
export type InitiationBody = { trackingNumber: string; attemptKey: string; expectedAmount: string };

/** The JSON body of an initiation request, or `null`. */
export function initiationBodyOf(request: Request): InitiationBody | null {
  return quoteBody(request) as InitiationBody | null;
}

export type CheckoutCallKind = 'placement' | 'binding' | 'fee' | 'initiation';
/**
 * One checkout request attempt; `status` is `0` when it failed before any response. `body` is the placement body of a
 * placement, `initiation` the body of an initiation (Ticket 27), otherwise `null`.
 */
export type CheckoutCall = { kind: CheckoutCallKind; route: string; status: number; body: PlacementBody | null;
  initiation: InitiationBody | null; postData: string | null };

function kindOf(request: Request): CheckoutCallKind | null {
  if (isInitiationRequest(request)) return 'initiation';
  if (isPlacementRequest(request)) return 'placement';
  if (isGuestBindingRequest(request)) return 'binding';
  if (isDeliveryFeeRequest(request)) return 'fee';
  return null;
}

/**
 * Records every checkout request attempt of the page with its status. `placements()`, `bindings()` and `fees()` leave
 * out the `401` attempts (an expired 10-second token the page repeats) but keep failed ones (`status` 0), so they count
 * requests; `placementIds()` reads every attempt, a `401` included, so "one id" also covers the repeated request.
 */
export function recordCheckout(page: Page) {
  const calls: CheckoutCall[] = [];
  const note = (request: Request, status: number) => {
    const kind = kindOf(request);
    if (kind === null) return;
    calls.push({ kind, route: checkoutRouteOf(request.url())!, status,
      body: kind === 'placement' ? placementBodyOf(request) : null,
      initiation: kind === 'initiation' ? initiationBodyOf(request) : null, postData: request.postData() });
  };
  page.on('response', (response) => note(response.request(), response.status()));
  page.on('requestfailed', (request) => note(request, 0));
  const of = (kind: CheckoutCallKind) => calls.filter((call) => call.kind === kind && call.status !== 401);
  return {
    calls,
    placements: () => of('placement'),
    bindings: () => of('binding'),
    fees: () => of('fee'),
    /** Ticket 27: the initiation requests (failed ones kept, `401` left out); each holds its body. */
    initiations: () => of('initiation'),
    /** Ticket 27: the distinct `attemptKey`s of every initiation attempt the page sent. */
    attemptKeys: () => [...new Set(calls.filter((call) => call.kind === 'initiation').map((call) => call.initiation?.attemptKey))],
    /** The distinct `placementId`s of every placement attempt the page sent (`401` and failed attempts included). */
    placementIds: () => [...new Set(calls.filter((call) => call.kind === 'placement').map((call) => call.body?.placementId))],
  };
}

const placementWait = { timeout: 30_000 };

/** Waits for the next non-`401` placement response (a token renewal may come first). Start it before the action. */
export function placementResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401 && isPlacementRequest(response.request()),
    placementWait);
}

const apiRequests = (url: URL) => url.href.startsWith(apiUrl);

/** A server answer the page did not see; `text` may hold a Tracking Number or password, so it is never printed. */
export type LostAnswer = { status: number; text: string };

/**
 * Sends each request matching `match` to the server, then resets the connection in the browser until `stop()`: the
 * server applied it, the page sees a network error. A `401` is fulfilled unchanged and not counted. The route survives
 * a reload, so call `stop()` before the request that must be answered.
 */
export async function loseCheckoutAnswer(page: Page, match: CheckoutMatch) {
  const answers: LostAnswer[] = [];
  const handler = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS' || !match(request)) return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    answers.push({ status: response.status(), text: await response.text() });
    await route.abort('connectionreset');
  };
  await page.route(apiRequests, handler);
  return {
    answers,
    lost: () => answers.length,
    arrived: (count = 1) => expect.poll(() => answers.length, `${count} lost checkout answer(s)`).toBeGreaterThanOrEqual(count),
    stop: () => page.unroute(apiRequests, handler),
  };
}

/**
 * Holds every request matching `match` before the server until `release(fail?)`: then each held request continues,
 * or fails as a network error, and later ones pass. `arrived(n)` waits for the n-th held request.
 */
export async function holdCheckout(page: Page, match: CheckoutMatch) {
  let held = 0;
  let open = false;
  let release!: (fail: boolean) => void;
  const released = new Promise<boolean>((resolve) => { release = resolve; });
  const handler = async (route: Route) => {
    const request = route.request();
    if (open || request.method() === 'OPTIONS' || !match(request)) return route.fallback();
    held += 1;
    const fail = await released;
    await (fail ? route.abort('failed') : route.fallback());
  };
  await page.route(apiRequests, handler);
  return {
    held: () => held,
    arrived: (count = 1) => expect.poll(() => held, `${count} held checkout request(s)`).toBeGreaterThanOrEqual(count),
    release: (fail = false) => { open = true; release(fail); },
    stop: () => page.unroute(apiRequests, handler),
  };
}

/** Fails every request matching `match` as a network error before the server until `stop()`. */
export async function failCheckout(page: Page, match: CheckoutMatch) {
  let failed = 0;
  const handler = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS' || !match(request)) return route.fallback();
    failed += 1;
    await route.abort('failed');
  };
  await page.route(apiRequests, handler);
  return { failed: () => failed, stop: () => page.unroute(apiRequests, handler) };
}

// ──────────────────────────────────────────── Storage ────────────────────────────────────────────

export type StoredPlacement = { v: 1; placementId: string; mode: 'guest' | 'account' };

/** Parses the raw `mediwish.checkout` value as stored (no normalising, so a spec compares it exactly); `null` stays null. */
export function parseStoredPlacement(raw: string | null): StoredPlacement | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as StoredPlacement;
  } catch {
    throw new Error('mediwish.checkout does not hold JSON');
  }
}

/** The parsed `sessionStorage['mediwish.checkout']`, or `null`. The page must be on the site origin. */
export async function storedPlacement(page: Page): Promise<StoredPlacement | null> {
  return parseStoredPlacement(await page.evaluate((key) => sessionStorage.getItem(key), placementStorageKey));
}

// ──────────────────────────────────────────── SQL readers ────────────────────────────────────────────

export type StoredOrderLine = {
  lineNumber: number; itemType: string; itemId: string; name: string; genericName: string | null; saleUnit: string;
  requireValidation: boolean; quantity: number; sellingPrice: string; mrp: string | null; unitPrice: string;
  unitSaving: string; discountId: string | null; discountTargetType: string | null; discountKind: string | null;
  discountValue: string | null; lineTotal: string;
};
export type StoredOrder = {
  trackingNumber: string; status: string; paymentMethod: string; customerUsername: string | null;
  guestBindingHash: string | null; hasVerifier: boolean; argon2idVerifier: boolean; placementId: string;
  hasFingerprint: boolean; recipientName: string; mobile: string; addressLine: string; city: string;
  itemsTotal: string; savingTotal: string; deliveryFee: string; originalTotal: string; pricedOn: string;
  lines: StoredOrderLine[]; outbox: number;
};

export type OrderScope = { customer: string } | { placementIds: string[] } | { trackingNumbers: string[] };

/** The `WHERE` clause of an `OrderScope`, after checking every value it puts in the SQL. Exported for unit tests. */
export function orderScopeSql(schema: string, scope: OrderScope): string {
  if ('customer' in scope) {
    checkedTarget('storedOrders', scope.customer);
    return `o.customer_user_id = (SELECT id FROM ${schema}.users WHERE username = '${scope.customer}')`;
  }
  if ('placementIds' in scope) {
    if (scope.placementIds.length === 0 || !scope.placementIds.every((id) => uuidPattern.test(id))) {
      throw new Error('storedOrders accepts only UUID placement ids');
    }
    return `o.placement_id IN (${scope.placementIds.map((id) => `'${id}'`).join(', ')})`;
  }
  if (scope.trackingNumbers.length === 0 || !scope.trackingNumbers.every((value) => trackingNumberPattern.test(value))) {
    throw new Error('storedOrders accepts only Tracking Numbers');
  }
  return `o.tracking_number IN (${scope.trackingNumbers.map((value) => `'${value}'`).join(', ')})`;
}

/**
 * The Orders in `scope`, oldest first, with their lines and `ORDER_PLACED` outbox count. Money is read as text, so it
 * keeps two decimals. The verifier is reported only as present and `$argon2id$`; the fingerprint only as present.
 */
export function storedOrders(scope: OrderScope): StoredOrder[] {
  const schema = checkedTarget('storedOrders');
  const where = orderScopeSql(schema, scope);
  const lines = `(SELECT coalesce(json_agg(json_build_object('lineNumber', l.line_number, 'itemType', l.item_type,`
    + ` 'itemId', l.item_id, 'name', l.name, 'genericName', l.generic_name, 'saleUnit', l.sale_unit,`
    + ` 'requireValidation', l.require_validation, 'quantity', l.quantity, 'sellingPrice', l.selling_price::text,`
    + ` 'mrp', l.mrp::text, 'unitPrice', l.unit_price::text, 'unitSaving', l.unit_saving::text,`
    + ` 'discountId', l.discount_id, 'discountTargetType', l.discount_target_type, 'discountKind', l.discount_kind,`
    + ` 'discountValue', l.discount_value::text, 'lineTotal', l.line_total::text) ORDER BY l.line_number), '[]'::json)`
    + ` FROM ${schema}.order_lines l WHERE l.order_id = o.id)`;
  const row = psql(`SELECT coalesce(json_agg(json_build_object('trackingNumber', o.tracking_number, 'status', o.status,`
    + ` 'paymentMethod', o.payment_method, 'customerUsername', u.username, 'guestBindingHash', o.guest_binding_hash,`
    + ` 'hasVerifier', o.guest_password_verifier IS NOT NULL,`
    + ` 'argon2idVerifier', coalesce(o.guest_password_verifier LIKE '$argon2id$%', false),`
    + ` 'placementId', o.placement_id, 'hasFingerprint', o.request_fingerprint IS NOT NULL,`
    + ` 'recipientName', o.recipient_name, 'mobile', o.mobile, 'addressLine', o.address_line, 'city', o.city,`
    + ` 'itemsTotal', o.items_total::text, 'savingTotal', o.saving_total::text, 'deliveryFee', o.delivery_fee::text,`
    + ` 'originalTotal', o.original_total::text, 'pricedOn', o.priced_on::text, 'lines', ${lines},`
    + ` 'outbox', (SELECT count(*) FROM ${schema}.outbox_events e WHERE e.order_id = o.id AND e.event_type = 'ORDER_PLACED'))`
    + ` ORDER BY o.placed_at, o.tracking_number), '[]'::json)`
    + ` FROM ${schema}.orders o LEFT JOIN ${schema}.users u ON u.id = o.customer_user_id WHERE ${where};`);
  if (!row) throw new Error('storedOrders returned no database projection');
  return JSON.parse(row) as StoredOrder[];
}

/** The total row counts of the three Order tables (every User); compare before and after, never against 0. */
export function orderTableCounts(): { orders: number; lines: number; outbox: number } {
  const schema = checkedTarget('orderTableCounts');
  return JSON.parse(psql(`SELECT json_build_object('orders', (SELECT count(*) FROM ${schema}.orders),`
    + ` 'lines', (SELECT count(*) FROM ${schema}.order_lines),`
    + ` 'outbox', (SELECT count(*) FROM ${schema}.outbox_events));`)) as { orders: number; lines: number; outbox: number };
}

/** A content hash of one Order's row, its lines and its outbox rows; equal before and after proves nothing rewrote it. */
export function orderRowFingerprint(trackingNumber: string): string {
  const schema = checkedTarget('orderRowFingerprint');
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error('orderRowFingerprint accepts only a Tracking Number');
  const order = `(SELECT id FROM ${schema}.orders WHERE tracking_number = '${trackingNumber}')`;
  const value = psql(`SELECT md5((SELECT o::text FROM ${schema}.orders o WHERE o.tracking_number = '${trackingNumber}')`
    + ` || '|' || coalesce((SELECT string_agg(l::text, '|' ORDER BY l.line_number) FROM ${schema}.order_lines l`
    + ` WHERE l.order_id = ${order}), '') || '|' || coalesce((SELECT string_agg(e::text, '|' ORDER BY e.id)`
    + ` FROM ${schema}.outbox_events e WHERE e.order_id = ${order}), ''));`);
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error('orderRowFingerprint found no Order');
  return value;
}

// ──────────────────────────────────────────── Secret scans ────────────────────────────────────────────

/** The forms a guest password could leak in: as displayed, canonical (upper case, no hyphens), and both lower-cased. */
export function secretForms(password: string): string[] {
  const canonical = password.toUpperCase().replace(/-/g, '');
  return [...new Set([password, canonical, password.toLowerCase(), canonical.toLowerCase()])];
}

// `@` admits a synthetic checkout email (Ticket 32); it has no meaning in `ILIKE`.
const scanValue = /^[A-Za-z0-9_.~+/=@-]{4,200}$/;

/** The case-insensitive `ILIKE` containment pattern of `value` (`%`, `_` and `\` escaped). Exported for unit tests. */
export function containmentPattern(value: string): string {
  if (!scanValue.test(value)) throw new Error('tablesContaining accepts only token-like values');
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * The names of the run schema's base tables any row of which contains one of `values` (case-insensitive, over the
 * row's text). Returns only table names, never values. Positive control: a Tracking Number is found in `orders`.
 */
export function tablesContaining(values: string[]): string[] {
  const schema = checkedTarget('tablesContaining');
  if (values.length === 0) throw new Error('tablesContaining needs values');
  const patterns = `ARRAY[${values.map((value) => `'${containmentPattern(value)}'`).join(', ')}]`;
  const tables = psql(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${schema}'`
    + " AND table_type = 'BASE TABLE' ORDER BY table_name;").split(/\r?\n/).filter((name) => name !== '');
  if (!tables.every((table) => /^[a-z_][a-z0-9_]*$/.test(table))) throw new Error('Unexpected table name');
  const probes = tables.map((table) => `SELECT '${table}' AS t WHERE EXISTS (SELECT 1 FROM ${schema}.${table} x`
    + ` WHERE x::text ILIKE ANY (${patterns}))`);
  const found = psql(`${probes.join(' UNION ALL ')} ORDER BY t;`);
  return found === '' ? [] : found.split(/\r?\n/);
}

// ──────────────────────────────────────────── Page helpers ────────────────────────────────────────────

/**
 * Replaces `navigator.clipboard` in every document of the page with a stub that records `writeText` calls (no OS
 * clipboard, no `clipboard-read` permission). Call before the first navigation.
 */
export async function stubClipboard(page: Page): Promise<{ writes: string[] }> {
  const writes: string[] = [];
  await page.exposeFunction('__mwClipboardWrite', (text: string) => { writes.push(text); });
  await page.addInitScript(() => {
    const record = (text: string) => (window as unknown as { __mwClipboardWrite: (value: string) => Promise<void> })
      .__mwClipboardWrite(text);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => record(String(text)).then(() => undefined),
        readText: () => Promise.reject(new DOMException('Not allowed', 'NotAllowedError')),
      },
    });
  });
  return { writes };
}

/** `/checkout` locators (plan §7.2–7.3; design `checkout.html` and `order-confirmation.html`). */
export function checkoutUi(page: Page) {
  const main = page.getByRole('main');
  const secret = main.locator('section.secret');
  const trackingText = /^\s*MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\s*$/;
  const passwordText = /^\s*[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}\s*$/;
  const trackingCode = main.locator('code').filter({ hasText: trackingText });
  const passwordCode = main.locator('code').filter({ hasText: passwordText });
  // A `has` locator is matched inside each outer element, so it must start at `page`: a `main`-rooted one would look
  // for a `main` inside `.secret-value` and never match (as `cartSupport.ts` `line`).
  const copyFor = (text: RegExp) => main.locator('.secret-value')
    .filter({ has: page.locator('code').filter({ hasText: text }) })
    .getByRole('button', { name: new RegExp(`^${checkoutCopy.copy}`) });
  const name = main.getByLabel(checkoutCopy.name, { exact: true });
  const mobile = main.getByLabel(checkoutCopy.mobile, { exact: true });
  const address = main.getByLabel(checkoutCopy.address, { exact: true });
  const city = main.getByLabel(checkoutCopy.city, { exact: true });
  const email = main.getByLabel(checkoutCopy.email, { exact: true });
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: checkoutCopy.title, exact: true }),
    signInLink: main.getByRole('link', { name: checkoutCopy.signIn, exact: true }),
    name,
    mobile,
    address,
    city,
    /** The four recipient fields in form order (Ticket 32's optional email is not one of them). */
    fields: [name, mobile, address, city],
    /** Ticket 32's guest **Email (optional)** field and its hint, present only when the option is on (plan D12). */
    email,
    emailHint: main.getByText(checkoutCopy.emailHint, { exact: true }),
    /** The saved-address radios only (Ticket 27 narrows it: the payment radios are `payment`, never counted here). */
    radios: main.getByRole('radio').and(main.locator(':not([name="checkout-payment"])')),
    newAddress: main.getByRole('radio', { name: checkoutCopy.newAddress }),
    cashOnDelivery: main.getByText(checkoutCopy.cashOnDelivery, { exact: true }),
    /** Ticket 27 (A13): the two payment radios, kept out of `fields`. */
    payment: {
      group: main.locator('input[name="checkout-payment"]'),
      cod: main.getByRole('radio', { name: checkoutCopy.cashOnDelivery, exact: true }),
      online: main.getByRole('radio', { name: checkoutCopy.payOnline, exact: true }),
    },
    /** Ticket 27 (A13): the ONLINE "Order placed" primary button **Pay ৳X online** (any amount). */
    payNow: main.getByRole('button', { name: /^Pay ৳[0-9,]+\.[0-9]{2} online$/ }),
    summary: main.locator('.totals'),
    placeOrder: main.getByRole('button', { name: new RegExp(`^(${escaped(checkoutCopy.placeOrder)}|${escaped(checkoutCopy.placing)})$`) }),
    tryAgain: main.getByRole('button', { name: checkoutCopy.retry, exact: true }),
    alerts: main.getByRole('alert'),
    alert: (text: string) => main.getByRole('alert').filter({ hasText: copyText(text) }),
    busy: main.locator('[aria-busy="true"]'),
    text: (value: string) => main.getByText(copyText(value)),
    cartLink: main.getByRole('link', { name: /cart/i }).and(main.locator(`a[href="${cartPath}"]`)),
    // "Order placed" view (plan §7.3).
    placedHeading: main.getByRole('heading', { name: checkoutCopy.placed, exact: true }),
    secret,
    trackingCode,
    passwordCode,
    copyTracking: copyFor(trackingText),
    copyPassword: copyFor(passwordText),
    copyButtons: main.locator('.secret-value').getByRole('button', { name: new RegExp(`^${checkoutCopy.copy}`) }),
    continueShopping: main.getByRole('link', { name: checkoutCopy.continueShopping, exact: true }),
    viewCart: main.getByRole('link', { name: checkoutCopy.viewCart, exact: true }),
    myOrders: page.getByRole('link', { name: /My orders/i }),
    saveAddress: main.getByRole('button', { name: checkoutCopy.saveAddress, exact: true }),
  };
}
export type CheckoutUi = ReturnType<typeof checkoutUi>;

/** The money amount after `label` in `text` (`৳1,234.50` → `1234.50`), or `null`. */
export function amountAfter(text: string, label: RegExp): string | null {
  const match = new RegExp(`${label.source}\\s*৳\\s?([0-9,]+\\.[0-9]{2})`).exec(text);
  return match ? match[1].replace(/,/g, '') : null;
}

/** The Summary's items total, Delivery and Total as money strings (`null` where a row is missing). */
async function checkoutSummary(ui: CheckoutUi): Promise<{ items: string | null; fee: string | null; total: string | null }> {
  const text = (await ui.summary.first().innerText()).replace(/\s+/g, ' ');
  return {
    items: amountAfter(text, /\b\d+ items?\b/),
    fee: amountAfter(text, new RegExp(escaped(checkoutCopy.deliveryFee))),
    total: amountAfter(text, new RegExp(escaped(checkoutCopy.total))),
  };
}

/**
 * Waits for the page's own ready state: the h1, no `aria-busy`, the Summary with Delivery = the illustrative fee and
 * Total = items + fee (and `items` when given), and the Delivery card: the Name field, or for an account with saved
 * addresses the radios.
 */
export async function ready(ui: CheckoutUi, options: { account?: boolean; items?: string } = {}): Promise<void> {
  await expect(ui.heading, 'the Checkout heading').toBeVisible();
  await expect(ui.busy, 'nothing is loading').toHaveCount(0);
  await waitForHydration(ui.placeOrder);
  await expect.poll(async () => {
    const summary = await checkoutSummary(ui);
    return summary.items !== null && summary.fee === illustrativeDeliveryFee
      && summary.total === checkoutTotal(summary.items) && (options.items === undefined || summary.items === options.items);
  }, { message: 'Summary: Delivery is the fee and Total = items + fee', timeout: 15_000 }).toBe(true);
  // Radios and fields may both be in the DOM (fields hidden until New address): take the first visible one.
  if (options.account) {
    await expect(ui.radios.first().or(ui.name).filter({ visible: true }).first(), 'the address choice').toBeVisible();
  }
  else await expect(ui.name, 'the recipient fields').toBeVisible();
}

/** The `/cart` additions of plan §7.1: the Summary's Delivery and Total and the **Checkout** link. */
export function cartCheckout(page: Page) {
  const main = page.getByRole('main');
  return {
    summary: main.locator('.totals'),
    grand: main.locator('.totals .grand'),
    checkout: main.getByRole('link', { name: cartCheckoutCopy.checkout, exact: true }),
    anyCheckoutLink: main.locator(`a[href="${checkoutPath}"]`),
  };
}

/** Presses the `/cart` **Checkout** link (the page must be on `/cart`) and waits for `/checkout`. */
export async function openCheckoutByLink(page: Page): Promise<void> {
  const link = cartCheckout(page).checkout;
  await expect(link, 'the /cart Checkout link').toBeVisible();
  await link.click();
  await expect(page).toHaveURL(checkoutPath);
}

/** The parsed body of a lost answer (it holds a Tracking Number and maybe a password: never print it). */
export function lostBody(answer: LostAnswer): PlacementAnswer {
  return JSON.parse(answer.text) as PlacementAnswer;
}

/** `/cart` shows Delivery = the fee, Total = `items` + fee, and the **Checkout** link to `/checkout`. */
export async function expectCartCheckout(page: Page, items: string): Promise<void> {
  const ui = cartCheckout(page);
  await expect(ui.summary).toHaveText(new RegExp(`${escaped(cartCheckoutCopy.delivery)}\\s*${escaped(taka(illustrativeDeliveryFee))}`));
  await expect(ui.grand).toHaveText(new RegExp(`${escaped(cartCheckoutCopy.total)}\\s*${escaped(taka(checkoutTotal(items)))}`));
  await expect(ui.checkout, 'the Checkout link').toHaveAttribute('href', checkoutPath);
}

/** A synthetic recipient in the accepted lengths and the 11-digit mobile format; an `email` only when given (Ticket 32). */
export function syntheticRecipient(overrides: Partial<GuestRecipient> = {}): GuestRecipient {
  return {
    recipientName: syntheticFullName(), mobile: syntheticMobile(),
    addressLine: `House ${word()}, Road 7`, city: 'Dhaka', ...overrides,
  };
}

/**
 * Fills the four recipient fields (after hydration, so React keeps the values) and, when `recipient.email` is given,
 * Ticket 32's guest email field (which waits for the field to appear once the option read answers).
 */
export async function fillRecipient(ui: CheckoutUi, recipient: GuestRecipient): Promise<void> {
  await ui.name.fill(recipient.recipientName);
  await ui.mobile.fill(recipient.mobile);
  await ui.address.fill(recipient.addressLine);
  await ui.city.fill(recipient.city);
  if (recipient.email !== undefined) await ui.email.fill(recipient.email);
}

/** The four recipient fields of a saved or created address. */
export function recipientOf(address: Pick<AddressFields, 'recipientName' | 'mobile' | 'addressLine' | 'city'>): Recipient {
  const { recipientName, mobile, addressLine, city } = address;
  return { recipientName, mobile, addressLine, city };
}

/** Presses **Save address** on the "Order placed" view; guards the Ticket 12 weekly and monthly allowance window. */
export async function pressSaveAddress(ui: CheckoutUi): Promise<void> {
  assertAwayFromDhakaPeriodStart();
  await ui.saveAddress.click();
}

// ──────────────────────────────────────────── Fixtures ────────────────────────────────────────────

/**
 * Product A of case 01: 30.00 (MRP 45.00) with a 10% Product Discount, so it sells at 27.00. Guards Dhaka midnight
 * first, since the Discount starts today. Returns the Product and the Discount id.
 */
export async function seedDiscountedProduct(admin: ApiActor, categoryId: string, name: string):
  Promise<{ product: Product; discountId: string }> {
  assertAwayFromDhakaMidnight();
  const product = await seedCartProduct(admin, categoryId, name, '30.00', '45.00');
  const discount = await discountApi(admin).create(discountDraft('PRODUCT', product.id, { kind: 'PERCENTAGE', value: '10' }));
  return { product, discountId: discount.id };
}

/**
 * Places an account Order through the real API for `customer`: seeds the account cart with `lines`, prices them with
 * the public quote, and posts the placement with `address`. Returns the `201` body. Used as a fixture (E2E-12-14) and by
 * the smoke spec; the browser flow is what the page specs test. Ticket 27: `method` defaults to `COD`.
 */
export async function placeAccountOrderThroughApi(http: APIRequestContext, customer: Customer, lines: QuoteRequestLine[],
  address: Recipient, method: PaymentMethod = 'COD'): Promise<PlacementAnswer> {
  await accountCartApi(http, customer).seed(lines);
  const quote = await cartApi(http).quote(lines);
  const auth = ProfileApi.forUser(http, customer);
  const response = await http.post(`${apiUrl}${checkoutRoutes.accountOrders}`, {
    headers: await auth.headers({ 'Content-Type': 'application/json' }),
    data: JSON.stringify({
      placementId: randomUUID(), paymentMethod: method, lines, address: recipientOf(address),
      expectedTotal: checkoutTotal(quote.summary.items),
    } satisfies PlacementBody),
  });
  return expectPlacementResponse(response, { status: 201, guest: false, method });
}

/**
 * The CSRF token of `http`'s cookie jar from `GET /api/auth/csrf` (the response also stores the `XSRF-TOKEN` cookie in
 * that jar, Ticket 25 E3). Fails on any other status than `200`. The token is never printed.
 */
export async function csrfToken(http: APIRequestContext): Promise<string> {
  const csrf = await http.get(`${apiUrl}/api/auth/csrf`);
  expect(csrf.status(), 'the CSRF token').toBe(200);
  const { csrfToken: token } = await csrf.json() as { csrfToken: string };
  return token;
}

/** A guest placement kept open (Ticket 27): its live context, CSRF token, sent body and checked `201` answer. */
export type OpenGuestPlacement = { http: APIRequestContext; csrf: string; body: PlacementBody; answer: PlacementAnswer };

/**
 * Places a guest Order through the real API in `http`, whose CSRF `token` it sends: the public quote for
 * `expectedTotal`, the guest binding (re-set unchanged when the context already holds one), then the guest placement
 * with `method` (Ticket 27), the four `address` fields of `recipient` and, when given, Ticket 32's top-level `email`,
 * checked as a guest `201`. Returns the sent body and the answer; the caller keeps the context.
 */
async function postGuestPlacementInContext(http: APIRequestContext, token: string, lines: QuoteRequestLine[],
  recipient: Recipient, email: string | undefined, method: PaymentMethod): Promise<{ body: PlacementBody; answer: PlacementAnswer }> {
  const quote = await cartApi(http).quote(lines);
  const binding = await http.post(`${apiUrl}${checkoutRoutes.guestBinding}`, { headers: { 'X-XSRF-TOKEN': token } });
  expect(binding.status(), 'the guest binding').toBe(204);
  const body: PlacementBody = {
    placementId: randomUUID(), paymentMethod: method, lines, address: recipientOf(recipient),
    expectedTotal: checkoutTotal(quote.summary.items), ...(email === undefined ? {} : { email }),
  };
  const response = await http.post(`${apiUrl}${checkoutRoutes.guestOrders}`, {
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
    data: JSON.stringify(body),
  });
  return { body, answer: await expectPlacementResponse(response, { status: 201, guest: true, method }) };
}

/**
 * Places a guest Order in `http` with `postGuestPlacementInContext` (Ticket 32: optional `email`; Ticket 27: `method`,
 * default `COD`). Returns the answer; the caller keeps the context.
 */
export async function placeGuestOrderInContext(http: APIRequestContext, token: string, lines: QuoteRequestLine[],
  recipient: Recipient, email?: string, method: PaymentMethod = 'COD'): Promise<PlacementAnswer> {
  return (await postGuestPlacementInContext(http, token, lines, recipient, email, method)).answer;
}

/**
 * Places a guest Order through the real API in a new request context and keeps the context (Ticket 27): CSRF token,
 * then `postGuestPlacementInContext` with `method` and Ticket 32's optional `email`. The caller disposes `http` (also on
 * failure after this returns); on a failure here it is disposed. The binding and CSRF token in `http` let the caller
 * replay the placement or initiate a payment for this Order.
 */
export async function openGuestPlacement(playwright: { request: APIRequest }, lines: QuoteRequestLine[],
  recipient: Recipient, method: PaymentMethod = 'COD', email?: string): Promise<OpenGuestPlacement> {
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try {
    const csrf = await csrfToken(http);
    const { body, answer } = await postGuestPlacementInContext(http, csrf, lines, recipient, email, method);
    return { http, csrf, body, answer };
  } catch (reason) {
    await http.dispose();
    throw reason;
  }
}

/**
 * Places a guest Order through the real API in its own request context (Ticket 33 fixture) with `openGuestPlacement`,
 * then disposes the context. Returns the Tracking Number, the once-only password and the placement's `placedAt`
 * (Ticket 30); none is ever printed. Ticket 27: `method` defaults to `COD`; Ticket 32: the optional checkout `email`.
 */
export async function placeGuestOrderThroughApi(playwright: { request: APIRequest }, lines: QuoteRequestLine[],
  recipient: Recipient, method: PaymentMethod = 'COD', email?: string):
  Promise<{ trackingNumber: string; password: string; placedAt: string }> {
  const { http, answer } = await openGuestPlacement(playwright, lines, recipient, method, email);
  try {
    return { trackingNumber: answer.order.trackingNumber, password: answer.guestPassword!, placedAt: answer.order.placedAt };
  } finally {
    await http.dispose();
  }
}

/**
 * The Order UUID of `trackingNumber`, read with SQL after the Tracking Number is checked. The only way a spec names a
 * guest Order's id (Ticket 33); another Customer's id is taken from that Customer's own history.
 */
export function orderIdOf(trackingNumber: string): string {
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error('orderIdOf accepts only a Tracking Number');
  const schema = checkedTarget('orderIdOf');
  const id = psql(`SELECT id FROM ${schema}.orders WHERE tracking_number = '${trackingNumber}';`);
  if (!uuidPattern.test(id)) throw new Error('orderIdOf found no Order');
  return id.toLowerCase();
}
