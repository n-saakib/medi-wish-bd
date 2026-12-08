import { expect, type APIRequestContext, type APIResponse, type Page, type Response } from '@playwright/test';
import { addFromCard, cardCart, openCart } from './cartSupport';
import {
  checkoutRoutes, checkoutUi, expectCheckoutError, expectPlacementResponse, fillRecipient, isInitiationRequest, moneyPattern,
  openCheckoutByLink, placementResponseWhere, ready, trackingNumberPattern, type CheckoutUi, type InitiationBody,
  type PlacementAnswer, type Recipient,
} from './checkoutSupport';
import { stubControlPaths, stubSteps, type StubCalls, type StubStep } from './paymentGatewayStub';
import { copyText, escaped } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { apiUrl, checkedTarget, psql, testGatewayStorePasswordVariable, testGatewayUrlVariable } from './testApi';

/**
 * Ticket 27 (online checkout and one authorized Payment Attempt) end-to-end helpers: the initiation contract the specs
 * depend on (E2E plan section 2, A3–A9), the payment copy, the gateway stub control client and the SQL read of the
 * attempt rows. Tracking Numbers, `attemptKey`s, gateway URLs, merchant references, session keys and the store
 * password stay in test memory and are never printed.
 */

export { isInitiationRequest, type InitiationBody };

/** The two initiation routes (A3). */
export const paymentRoutes = {
  guest: checkoutRoutes.guestPaymentAttempts,
  account: checkoutRoutes.accountPaymentAttempts,
  /** Reserved for Ticket 28 and denied in Ticket 27 (A4). */
  sslcommerzReturn: '/api/payments/sslcommerz/return',
  sslcommerzIpn: '/api/payments/sslcommerz/ipn',
} as const;
export type PaymentRoute = typeof paymentRoutes.guest | typeof paymentRoutes.account;

/** The English copy of impl 7.2–7.4 and the Ticket 26 online SMS (A15) as the specs read it. */
export const paymentCopy = {
  payOnline: 'Pay online',
  payOnlineMethods: 'bKash, Nagad, Rocket, card',
  payOnlineNote: (total: string) => `Pay ${total} online to complete your order.`,
  payNow: (total: string) => `Pay ${total} online`,
  confirmingPayment: 'Confirming your payment',
  dontPayAgain: 'Please don’t pay again.',
  checkAgain: 'Check again',
  tryAgain: 'Try again',
  unreachable: 'We couldn’t reach Medi Wish. Try again.',
  paymentUnavailable: 'Online payment isn’t available right now. Your order is saved; try again shortly.',
  paymentChanged: 'This order can’t be paid online at this amount now. Check your order and try again.',
  paymentInProgress: 'A payment for this order is already in progress. Please don’t pay again.',
  myOrders: 'My orders',
  trackOrder: 'Track order',
  /** The read views (A16). */
  onlinePayment: 'Online payment',
  /** `notification.ORDER_PLACED.online.sms` with the Tracking Number and the total (A15). */
  onlineSms: (trackingNumber: string, total: string) =>
    `Medi Wish: your order ${trackingNumber} is placed. Total Tk ${total}, to be paid online.`
    + ' Keep your Tracking Number to follow your order.',
  /** The gateway stub's page title. */
  gatewayPageTitle: 'Test payment gateway',
} as const;

/** The exact key sets of an `OPEN` and a `VERIFYING` attempt (A6). */
export const openAnswerKeys = ['amount', 'currency', 'gatewayUrl', 'state'];
export const verifyingAnswerKeys = ['amount', 'currency', 'state'];
const answerKeys = ['attempt', 'replayed'];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** `MWP` + 20 Crockford Base32 symbols (A5). */
export const merchantReferencePattern = /^MWP[0-9A-HJKMNP-TV-Z]{20}$/;

export type AttemptState = 'OPEN' | 'VERIFYING';
export type AttemptAnswer = { attempt: { state: AttemptState; amount: string; currency: 'BDT'; gatewayUrl?: string };
  replayed: boolean };

/** The gateway stub origin of the run (`MEDI_WISH_TEST_GATEWAY_URL`, set by `testApi.ts`). */
export function gatewayOrigin(): string {
  const origin = process.env[testGatewayUrlVariable] ?? '';
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw new Error('The gateway stub origin is not set by the test API setup');
  return origin;
}

/** The run's synthetic store password, for the secret scans only (never printed). */
export function storePassword(): string {
  const value = process.env[testGatewayStorePasswordVariable] ?? '';
  if (!/^[0-9a-f]{36}$/.test(value)) throw new Error('The gateway store password is not set by the test API setup');
  return value;
}

/** A fresh initiation body for `trackingNumber` at `expectedAmount`, with a new `attemptKey` unless one is given. */
export function initiationBody(trackingNumber: string, expectedAmount: string, attemptKey: string = crypto.randomUUID()):
  InitiationBody {
  return { trackingNumber, attemptKey, expectedAmount };
}

/**
 * Asserts an initiation success: status (`201` new, `200` replay), `no-store`, a request id, exact keys, `replayed`
 * matching the status, the expected `state` and `amount`, `BDT`, and for `OPEN` a `gatewayUrl` on the stub's
 * `/gateway/` page (`origin`, default the run's stub). No merchant reference, session key or id beyond the URL's key.
 * Returns the body. Pure apart from reading the response.
 */
export async function expectAttemptAnswer(response: Pick<APIResponse, 'status' | 'headers' | 'text'>,
  options: { status: 200 | 201; state: AttemptState; amount: string; origin?: string }): Promise<AttemptAnswer> {
  expect(response.status(), 'initiation status').toBe(options.status);
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  return expectAttemptBody(JSON.parse(await response.text()) as unknown, options);
}

/** The body part of `expectAttemptAnswer`. Pure, so `tests/paymentSupport.test.ts` covers it. */
export function expectAttemptBody(body: unknown,
  options: { status: 200 | 201; state: AttemptState; amount: string; origin?: string }): AttemptAnswer {
  expect(body !== null && typeof body === 'object', 'a JSON object').toBe(true);
  expect(Object.keys(body as object).sort(), 'initiation answer keys').toEqual(answerKeys);
  const answer = body as AttemptAnswer;
  expect(answer.replayed, 'replayed').toBe(options.status === 200);
  const attempt = answer.attempt;
  expect(attempt !== null && typeof attempt === 'object', 'attempt is an object').toBe(true);
  expect(Object.keys(attempt).sort(), 'attempt keys')
    .toEqual(options.state === 'OPEN' ? openAnswerKeys : verifyingAnswerKeys);
  expect(attempt.state, 'attempt state').toBe(options.state);
  expect(moneyPattern.test(attempt.amount), 'amount is a money string').toBe(true);
  expect(attempt.amount, 'the expected amount').toBe(options.amount);
  expect(attempt.currency, 'currency').toBe('BDT');
  if (options.state === 'OPEN') {
    const url = new URL(String(attempt.gatewayUrl));
    expect(url.origin === (options.origin ?? gatewayOrigin()), 'the gateway URL is on the stub origin').toBe(true);
    expect(/^\/gateway\/[0-9a-f]{32}$/.test(url.pathname), 'the gateway URL is a stub session page').toBe(true);
  }
  return answer;
}

/** Asserts a bounded payment error (`{code,message,requestId}`, `no-store`, request id) and returns it. */
export function expectPaymentError(response: Pick<APIResponse, 'status' | 'headers' | 'text'>, status: number, code: string):
  Promise<{ code: string; message: string; requestId: string }> {
  return expectCheckoutError(response, status, code);
}

/**
 * Posts an initiation on `http`: the guest route with `csrf` (the context holds the binding cookie), or the account
 * route with `bearer` or ready-made `headers` (for example `ProfileApi.headers()`). Returns the raw response; nothing
 * is printed.
 */
export function initiate(http: APIRequestContext, route: PaymentRoute, body: unknown,
  auth: { csrf?: string; bearer?: string; headers?: Record<string, string> } = {}): Promise<APIResponse> {
  const headers: Record<string, string> = { ...auth.headers, 'Content-Type': 'application/json' };
  if (auth.csrf !== undefined) headers['X-XSRF-TOKEN'] = auth.csrf;
  if (auth.bearer !== undefined) headers.Authorization = `Bearer ${auth.bearer}`;
  return http.post(`${apiUrl}${route}`, { headers, data: JSON.stringify(body) });
}

/** Waits for the next non-`401` initiation response of the page. Start it before the action. */
export function initiationResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401 && isInitiationRequest(response.request()),
    { timeout: 30_000 });
}

/**
 * The ONLINE "Order placed" payment locators (impl 7.2, D19). The notice's role, heading level and wrappers are what T3
 * builds (E2E-27-08 records them), so `notice` is the innermost element inside `main` holding the title, the "don't pay
 * again" text and the actor's link (D19 puts the link in the notice).
 *
 * A `has` locator is matched inside each candidate, so it must start from `page`, not from `main`: a `main`-rooted inner
 * locator looks for a `main` inside the candidate and never matches (Playwright `filter({ has })`).
 */
export function paymentUi(page: Page) {
  const main = page.getByRole('main');
  const noticeTitle = main.getByText(paymentCopy.confirmingPayment, { exact: true });
  const notice = main.locator('*')
    .filter({ has: page.getByText(paymentCopy.confirmingPayment, { exact: true }) })
    .filter({ hasText: copyText(paymentCopy.dontPayAgain) })
    .filter({ has: page.getByRole('link', { name: new RegExp(`^(${paymentCopy.myOrders}|${paymentCopy.trackOrder})$`) }) })
    .last();
  return {
    main,
    /** The primary **Pay ৳X online** of `total` (a money string), or of any amount. */
    payNow: (total?: string) => main.getByRole('button', {
      name: total === undefined ? /^Pay ৳[0-9,]+\.[0-9]{2} online$/ : new RegExp(`^${escaped(paymentCopy.payNow(taka(total)))}$`),
    }),
    anyPay: main.getByRole('button', { name: /^Pay ৳/ }),
    note: (total: string) => main.getByText(copyText(paymentCopy.payOnlineNote(taka(total)))),
    noticeTitle,
    notice,
    checkAgain: main.getByRole('button', { name: paymentCopy.checkAgain, exact: true }),
    tryAgain: main.getByRole('button', { name: paymentCopy.tryAgain, exact: true }),
    /** The actor's link inside the notice or beside a message: **My orders** or **Track order**. */
    myOrders: main.getByRole('link', { name: paymentCopy.myOrders, exact: true }),
    trackOrder: main.getByRole('link', { name: paymentCopy.trackOrder, exact: true }),
    message: (text: string) => main.getByText(copyText(text)),
    /**
     * Whether focus is on the notice or inside it, or on a wrapper inside `main` that holds the title (T3 may focus an
     * outer notice element, the title itself, or the innermost container).
     */
    noticeHasFocus: async () => await noticeTitle.evaluate((title) => {
      const active = document.activeElement;
      const region = title.closest('main');
      return active !== null && region !== null && active !== region && region.contains(active) && active.contains(title);
    }) || await notice.evaluate((element) => element.contains(document.activeElement)),
  };
}
export type PaymentUi = ReturnType<typeof paymentUi>;

/** The gateway stub page (`/gateway/<sessionkey>`) shows `amount` and `BDT`. */
export async function expectGatewayPage(page: Page, amount: string, origin: string = gatewayOrigin()): Promise<void> {
  await expect.poll(() => new URL(page.url()).origin === origin, { message: 'the tab is on the gateway stub', timeout: 30_000 })
    .toBe(true);
  expect(/^\/gateway\/[0-9a-f]{32}$/.test(new URL(page.url()).pathname), 'a stub session page').toBe(true);
  await expect(page).toHaveTitle(paymentCopy.gatewayPageTitle);
  await expect(page.locator('#amount')).toHaveText(amount);
  await expect(page.locator('#currency')).toHaveText('BDT');
}

// ──────────────────────────────────────── Browser flows ────────────────────────────────────────

/**
 * A guest adds `quantity` of `product` from its category card, opens `/cart` → **Checkout** and waits for the ready
 * form with `items` as the items total. Returns the checkout locators.
 */
export async function openGuestCheckout(page: Page, categoryId: string, product: { name: string }, items: string,
  quantity = 1): Promise<CheckoutUi> {
  const ui = checkoutUi(page);
  await openStorefront(page, `/categories/${categoryId}`);
  const card = storefront(page).card(product.name);
  await addFromCard(card, product.name);
  for (let count = 1; count < quantity; count += 1) {
    await cardCart(card, product.name).increase.click();
    await expect.poll(() => cardCart(card, product.name).count()).toBe(count + 1);
  }
  await openCart(page);
  await openCheckoutByLink(page);
  await ready(ui, { items });
  return ui;
}

/**
 * On a ready `/checkout`: selects **Pay online** (unless `method` is `COD`), fills `recipient` when given, presses
 * **Place order** and returns the checked placement answer (`201` by default).
 */
export async function placeFromCheckout(page: Page, ui: CheckoutUi, options: { recipient?: Recipient; guest: boolean;
  method?: 'COD' | 'ONLINE'; status?: 200 | 201 }): Promise<PlacementAnswer> {
  const method = options.method ?? 'ONLINE';
  await (method === 'ONLINE' ? ui.payment.online : ui.payment.cod).check();
  if (options.recipient !== undefined) await fillRecipient(ui, options.recipient);
  const answered = placementResponseWhere(page);
  await ui.placeOrder.click();
  return expectPlacementResponse(await answered, { status: options.status ?? 201, guest: options.guest, method });
}

/** Presses **Pay ৳`total` online** and returns the first answered (not `401`) initiation response. */
export async function pressPay(page: Page, total: string): Promise<Response> {
  const answered = initiationResponseWhere(page);
  await paymentUi(page).payNow(total).click();
  return answered;
}

// ──────────────────────────────────────── Gateway stub control ────────────────────────────────────────

/** One recorded session call (store password reduced to `credentialMatches`). */
export type GatewayCall = StubCalls['calls'][number];

/**
 * The control client of the run's gateway stub (`paymentGatewayStub.ts`): `script(steps)` replaces the step queue,
 * `release()` releases held calls, `reset()` clears calls, script and sessions, `calls()` reads the record, and
 * `callsFor(reference)` filters it by `tran_id`. A `beforeEach` resets it.
 */
export function gatewayStub(origin: string = gatewayOrigin()) {
  const control = async (pathname: string, init?: RequestInit): Promise<globalThis.Response> => {
    const answer = await fetch(`${origin}${pathname}`, init);
    if (!answer.ok) throw new Error(`The gateway stub refused ${pathname} with ${answer.status}`);
    return answer;
  };
  const calls = async (): Promise<StubCalls> => await (await control(stubControlPaths.calls)).json() as StubCalls;
  return {
    origin,
    script: async (steps: StubStep[]): Promise<void> => {
      for (const step of steps) if (!stubSteps.includes(step)) throw new Error('Unknown gateway stub step');
      await control(stubControlPaths.script, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ steps }),
      });
    },
    release: async (): Promise<void> => { await control(stubControlPaths.release, { method: 'POST' }); },
    reset: async (): Promise<void> => { await control(stubControlPaths.reset, { method: 'POST' }); },
    calls,
    /** The recorded calls whose `tran_id` is one of `references` (the test's own attempts). */
    callsFor: async (references: string[]): Promise<GatewayCall[]> =>
      (await calls()).calls.filter((call) => references.includes(call.fields.tran_id ?? '')),
    /**
     * The recorded calls whose `cus_name` is `recipientName` (the test's own Orders when no attempt row, and so no
     * reference, exists). Compare the count only, so a failure prints no call.
     */
    callsForRecipient: async (recipientName: string): Promise<GatewayCall[]> =>
      (await calls()).calls.filter((call) => call.fields.cus_name === recipientName),
    /** Waits until at least `count` calls are held. */
    held: (count = 1) => expect.poll(async () => (await calls()).held, { message: `${count} held gateway call(s)`,
      timeout: 15_000 }).toBeGreaterThanOrEqual(count),
  };
}
export type GatewayStubClient = ReturnType<typeof gatewayStub>;

// ──────────────────────────────────────── Database reads and fixtures ────────────────────────────────────────

/** One `payment_attempts` row, as the specs compare it (A5); the reference is never printed. */
export type StoredAttempt = { merchantReference: string; state: 'INITIATING' | 'OPEN' | 'UNKNOWN' | 'NOT_OPENED';
  amount: string; currency: string; hasGatewayUrl: boolean };

function checkedTrackingNumber(helper: string, trackingNumber: string): string {
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error(`${helper} accepts only a Tracking Number`);
  return trackingNumber;
}

/** The SQL `paymentAttempts` sends for `trackingNumber` in `schema`, oldest first. Pure. */
export function paymentAttemptsSql(schema: string, trackingNumber: string): string {
  return `SELECT coalesce(json_agg(json_build_object('merchantReference', a.merchant_reference, 'state', a.state,`
    + ` 'amount', a.amount::text, 'currency', a.currency, 'hasGatewayUrl', a.gateway_url IS NOT NULL)`
    + ` ORDER BY a.created_at, a.merchant_reference), '[]'::json) FROM ${schema}.payment_attempts a`
    + ` JOIN ${schema}.orders o ON o.id = a.order_id WHERE o.tracking_number = '${trackingNumber}';`;
}

/** The attempt rows of the Order `trackingNumber`, oldest first, read with SQL (the only place a reference appears). */
export function paymentAttempts(trackingNumber: string): StoredAttempt[] {
  const checked = checkedTrackingNumber('paymentAttempts', trackingNumber);
  const schema = checkedTarget('paymentAttempts');
  const rows = psql(paymentAttemptsSql(schema, checked));
  if (!rows) throw new Error('paymentAttempts returned no database projection');
  return JSON.parse(rows) as StoredAttempt[];
}

/**
 * The SQL `reduceOrder` sends: in one transaction, the first line of the Order with quantity ≥ 2 loses one unit, and
 * `line_total`, `items_total`, `saving_total` and `original_total` follow, so every CHECK holds (E2E plan section 4;
 * a stand-in for Ticket 39). Returns the new `original_total`. Pure.
 */
export function reduceOrderSql(schema: string, trackingNumber: string): string {
  return `BEGIN; WITH target AS (SELECT l.order_id, l.line_number, l.unit_price, l.unit_saving`
    + ` FROM ${schema}.order_lines l JOIN ${schema}.orders o ON o.id = l.order_id`
    + ` WHERE o.tracking_number = '${trackingNumber}' AND l.quantity >= 2 ORDER BY l.line_number LIMIT 1),`
    + ` lowered AS (UPDATE ${schema}.order_lines l SET quantity = l.quantity - 1, line_total = l.line_total - t.unit_price`
    + ` FROM target t WHERE l.order_id = t.order_id AND l.line_number = t.line_number`
    + ` RETURNING t.order_id, t.unit_price, t.unit_saving)`
    + ` UPDATE ${schema}.orders o SET items_total = o.items_total - w.unit_price,`
    + ` saving_total = o.saving_total - w.unit_saving, original_total = o.original_total - w.unit_price`
    + ` FROM lowered w WHERE o.id = w.order_id RETURNING o.original_total::text; COMMIT;`;
}

/** Lowers one unit of the Order `trackingNumber` (it must have a line of quantity ≥ 2); returns the new total. */
export function reduceOrder(trackingNumber: string): string {
  const checked = checkedTrackingNumber('reduceOrder', trackingNumber);
  const schema = checkedTarget('reduceOrder');
  const total = psql(reduceOrderSql(schema, checked));
  if (!moneyPattern.test(total)) throw new Error('reduceOrder found no line of quantity 2 or more');
  return total;
}

/** A client-minted `attemptKey` is a version-4 UUID (A2). */
export function isAttemptKey(value: unknown): boolean {
  return typeof value === 'string' && uuidPattern.test(value);
}
