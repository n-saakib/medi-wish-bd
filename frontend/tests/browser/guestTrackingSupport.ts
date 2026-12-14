import { randomInt } from 'node:crypto';
import {
  expect, type APIRequestContext, type APIResponse, type BrowserContext, type Cookie, type Locator, type Page, type Response,
} from '@playwright/test';
import { formatDateTime, storedText, type RequestMatch } from './accountRecoverySupport';
import { addFromCard, openCart, summaryRow, waitForHydration } from './cartSupport';
import {
  checkoutUi, csrfToken, expectPlacementResponse, fillRecipient, openCheckoutByLink, placementBodyOf, placementResponseWhere,
  ready, trackingNumberPattern, type PlacementBody, type Recipient, type StoredOrder,
} from './checkoutSupport';
import {
  customerStatusText, detailUi, expectOrderDetail, orderDetailKeys, orderHistoryCopy, type CustomerOrderStatus,
  type CancellationOption, type OrderDetail,
} from './orderHistorySupport';
import { expectError } from './profileSupport';
import { copyText, escaped } from './searchSupport';
import { copyPattern, openStorefront, storefront, taka } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 30 (view one guest Order with its Tracking Number and password) end-to-end helpers: the test-owned contract
 * of plan §4 and §7 (E2E plan A1–A15), a lookup client over one request context, cookie and token readers, request
 * matchers for `holdNext`, guarded SQL for the credential version, a browser-store scan and the `/track` page objects.
 * Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: a Tracking Number, password, cookie value or Order id never goes into a title, log line, error message or
 * URL built here; comparisons are boolean, so a failure prints the step, not the value.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The API routes (plan §4.1) and the pages (plan §7.1); no route or page ever carries an identifier (D15). */
export const guestTrackingRoutes = {
  csrf: '/api/auth/csrf',
  lookup: '/api/guest-orders/lookup',
  current: '/api/guest-orders/current',
  formPage: '/track',
  orderPage: '/track/order',
} as const;

/** The derived-access cookie (plan D2, D3; A4) and the only path it is sent to. */
export const guestAccessCookieName = 'MW_GUEST_ORDER';
export const guestAccessCookiePath = '/api/guest-orders';

/** The signed token's audience, claim keys (sorted) and lifetime in seconds (plan D2). */
export const guestTokenAudience = 'medi-wish-guest-order';
export const guestTokenType = 'guest-order+jwt';
export const guestTokenClaimKeys = ['aud', 'exp', 'iat', 'iss', 'sub', 'typ', 'ver'];
export const guestAccessLifetimeSeconds = 1800;

/** The `GET current` body keys (plan D11; A5): Ticket 33's detail keys without `id`. */
export const trackedOrderKeys = orderDetailKeys.filter((key) => key !== 'id');

/** Shape-valid lookups per (Tracking Number, client address) in one 10-minute window; the next is `429` (D9; A8). */
export const lookupAttemptLimit = 5;

/**
 * The English `tracking` strings of plan §7.2–7.5 as the specs read them, plus `header.trackOrder` and
 * `orders.guestPrompt`. Match strings with an apostrophe through `copyPattern` or `copyText`.
 */
export const guestTrackingCopy = {
  title: 'Track your order',
  trackingNumberLabel: 'Tracking Number',
  passwordLabel: 'Password',
  trackingNumberPlaceholder: 'MW-XXXX-XXXX',
  trackingNumberInvalid: 'Enter the Tracking Number as shown, like MW-7K3Q-92XD.',
  passwordInvalid: 'Enter the 12-character password, like XXXX-XXXX-XXXX.',
  submit: 'Track',
  submitting: 'Checking…',
  mismatch: 'Tracking Number and password don’t match.',
  tooManyAttempts: 'Too many tries. Wait 10 minutes and try again.',
  invalid: 'Check the Tracking Number and password and try again.',
  unavailable: 'We couldn’t reach Medi Wish. Try again.',
  accessEnded: 'Enter your Tracking Number and password again.',
  lostPassword: 'Lost your password? Contact Medi Wish support to get a new password.',
  signedInPrompt: 'Ordered while signed in?',
  myOrders: 'My orders',
  trackAnother: 'Track another order',
  loading: 'Loading your order…',
  retry: 'Try again',
  /** `orders.detailTitle`, the `/track/order` document title (plan §7.1). */
  orderTitle: 'Order details',
  /** `header.trackOrder` (plan §7.4). */
  headerLink: 'Track order',
  /** `orders.guestPrompt` on My orders: the line and its link (plan §7.4). */
  guestPrompt: 'Ordered as a guest?',
  guestPromptLink: 'Track it here',
  /** The design's "Forgot password?" link, left out while Ticket 31 is on hold (plan §7.6). */
  forgotPassword: 'Forgot password?',
} as const;

// ───────────────────────────────────────────── Body checks ─────────────────────────────────────────────

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Stands in for the Order id the tracked body never carries, so `expectOrderDetail` can check the rest unchanged. */
const absentId = 'tracked-order-has-no-id';

export type TrackedOrder = Omit<OrderDetail, 'id'>;

/**
 * Asserts a `GET current` body of plan §4.3 against the database snapshot `stored` and returns it typed: exactly the
 * D11 keys (no `id`), then the line, summary and delivery checks of Ticket 33's `expectOrderDetail`, so the snapshot
 * comparison is not duplicated. `placedAt` comes from the placement answer. Pure.
 */
export function expectTrackedOrder(body: unknown, stored: StoredOrder,
  options: { placedAt: string; cancellation?: CancellationOption; quantities?: number[] }): TrackedOrder {
  expect(isObject(body), 'the tracked Order is a JSON object').toBe(true);
  expect('id' in (body as object), 'the tracked Order carries no id').toBe(false);
  expect(Object.keys(body as object).sort(), 'tracked Order keys').toEqual(trackedOrderKeys);
  expectOrderDetail({ ...(body as object), id: absentId }, stored, { ...options, id: absentId });
  return body as TrackedOrder;
}

/** The parts of a page `Response` or an `APIResponse` the checks need. */
type AnyResponse = {
  status(): number;
  headers(): Record<string, string>;
  headersArray(): { name: string; value: string }[] | Promise<{ name: string; value: string }[]>;
  text(): Promise<string>;
};

/** One parsed `Set-Cookie` header: name, value and lower-cased attribute names with their values (`''` when bare). */
export type SetCookie = { name: string; value: string; attributes: Record<string, string> };

/** The parsed `Set-Cookie` headers of a response (each header is one cookie). */
export async function setCookies(response: Pick<AnyResponse, 'headersArray'>): Promise<SetCookie[]> {
  return (await response.headersArray()).filter((header) => header.name.toLowerCase() === 'set-cookie')
    .flatMap((header) => header.value.split('\n'))
    .map((line) => {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const equals = pair.indexOf('=');
      return {
        name: pair.slice(0, equals), value: pair.slice(equals + 1),
        attributes: Object.fromEntries(attributes.filter((part) => part !== '').map((part) => {
          const at = part.indexOf('=');
          return at < 0 ? [part.toLowerCase(), ''] : [part.slice(0, at).toLowerCase(), part.slice(at + 1)];
        })),
      };
    });
}

/** The access cookies a response sets (`Set-Cookie: MW_GUEST_ORDER=…`). */
export async function accessCookiesSet(response: Pick<AnyResponse, 'headersArray'>): Promise<SetCookie[]> {
  return (await setCookies(response)).filter((cookie) => cookie.name === guestAccessCookieName);
}

function expectCorrelatedNoStore(response: AnyResponse, what: string): void {
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', `${what}: Cache-Control`).toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(headers['x-request-id'] ?? '', `${what}: X-Request-ID`).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
}

/**
 * A lookup that opened the Order (plan D12; A3, A4): `204` with an empty body, `no-store`, `X-Request-ID` and exactly
 * one `Set-Cookie` for `MW_GUEST_ORDER`, which is HttpOnly, `SameSite=Strict`, on `/api/guest-orders` and a
 * browser-session cookie (no `Max-Age` or `Expires`).
 */
export async function expectOpened(response: AnyResponse): Promise<void> {
  expect(response.status(), 'the lookup status').toBe(204);
  expect(await response.text(), 'the lookup answers with an empty body').toBe('');
  expectCorrelatedNoStore(response, 'the lookup');
  const cookies = await accessCookiesSet(response);
  expect(cookies.length, 'exactly one access cookie is set').toBe(1);
  const [cookie] = cookies;
  expect(cookie.value.length > 0, 'the access cookie has a value').toBe(true);
  expect('httponly' in cookie.attributes, 'the access cookie is HttpOnly').toBe(true);
  expect(cookie.attributes.samesite?.toLowerCase(), 'the access cookie is SameSite=Strict').toBe('strict');
  expect(cookie.attributes.path, 'the access cookie path').toBe(guestAccessCookiePath);
  expect('max-age' in cookie.attributes || 'expires' in cookie.attributes, 'the access cookie lives for the browser session')
    .toBe(false);
}

/**
 * Every response is the bounded envelope with `status` and `code`, `no-store` and a request id, sets no access
 * cookie, holds no value of `absent`, and all bodies are equal apart from `requestId` (D5; A7, A8).
 */
export async function expectSameRefusal(responses: APIResponse[], expected: { status: number; code: string },
  absent: string[]): Promise<void> {
  expect(responses.length, 'responses to compare').toBeGreaterThan(0);
  const bodies: Record<string, unknown>[] = [];
  for (const [index, response] of responses.entries()) {
    const text = await response.text();
    for (const [position, value] of absent.entries()) {
      expect(text.includes(value), `refusal ${index} holds no private value ${position}`).toBe(false);
    }
    // A fixed message first: `expectError` prints the body when the status differs.
    expect(response.status(), `refusal ${index} status`).toBe(expected.status);
    const rest: Record<string, unknown> = { ...await expectError(response, expected.status, expected.code) };
    expect((await accessCookiesSet(response)).length, `refusal ${index} sets no access cookie`).toBe(0);
    delete rest.requestId;
    bodies.push(rest);
  }
  for (const [index, body] of bodies.entries()) {
    expect(body, `refusal ${index} equals the first apart from requestId`).toEqual(bodies[0]);
  }
}

/** The decoded payload of a signed token (in test memory only; never printed). Throws on a value that is not a JWT. */
export function tokenPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) {
    throw new Error('The access cookie does not hold a signed token');
  }
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown;
  if (!isObject(payload)) throw new Error('The access token payload is not a JSON object');
  return payload;
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

export type LookupBody = Record<string, unknown> | string;

/**
 * The guest-order routes over one request context, whose cookie jar is one browser session. Every method returns the
 * raw response. `lookup` sends a string body exactly as written and an object as its JSON, never normalised, so a
 * malformed case stays malformed; the CSRF header comes from `csrfToken(http)` and is left out with `csrf: false`.
 */
export function trackingApi(http: APIRequestContext) {
  const raw = (method: string, pathAndQuery: string, init: { headers?: Record<string, string>; data?: string } = {}):
    Promise<APIResponse> => http.fetch(`${apiUrl}${pathAndQuery}`, { method, ...init });
  const csrfHeader = async (csrf: boolean): Promise<Record<string, string>> =>
    (csrf ? { 'X-XSRF-TOKEN': await csrfToken(http) } : {});
  return {
    raw,
    lookup: async (body: LookupBody, { csrf = true, contentType = 'application/json' } = {}) =>
      raw('POST', guestTrackingRoutes.lookup, {
        headers: { 'Content-Type': contentType, ...await csrfHeader(csrf) },
        data: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    current: (query = '') => raw('GET', `${guestTrackingRoutes.current}${query}`),
    end: async ({ csrf = true } = {}) => raw('DELETE', guestTrackingRoutes.current, { headers: await csrfHeader(csrf) }),
  };
}
export type TrackingApi = ReturnType<typeof trackingApi>;

/** The `MW_GUEST_ORDER` cookie of a browser context or a request context, with its attributes, or `null`. */
export async function accessCookie(context: BrowserContext | APIRequestContext): Promise<Cookie | null> {
  const cookies: Cookie[] = 'cookies' in context ? await context.cookies() : (await context.storageState()).cookies;
  return cookies.find((cookie) => cookie.name === guestAccessCookieName) ?? null;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

/** `POST /api/guest-orders/lookup` on the API origin, for `holdNext` and `loseFirstResponse`. */
export const isLookupRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && url.pathname === guestTrackingRoutes.lookup;
/** `GET /api/guest-orders/current` (any query) on the API origin. */
export const isCurrentRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === guestTrackingRoutes.current;
/** `DELETE /api/guest-orders/current` on the API origin. */
export const isEndRequest: RequestMatch = (url, method) => method === 'DELETE' && url.origin === apiUrl
  && url.pathname === guestTrackingRoutes.current;

const responseWait = { timeout: 30_000 };

/** The next response of the page that `match` selects; start it before the action. */
export function trackingResponseWhere(page: Page, match: RequestMatch): Promise<Response> {
  return page.waitForResponse((response) => match(new URL(response.url()), response.request().method()), responseWait);
}

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function checkedTrackingNumber(helper: string, value: string): string {
  if (!trackingNumberPattern.test(value)) throw new Error(`${helper} accepts only a Tracking Number`);
  return value;
}

/** A random Tracking Number of the fixed format that `psql` confirms no Order holds; retries on a collision. */
export function unknownTrackingNumber(): string {
  const schema = checkedTarget('unknownTrackingNumber');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const group = () => Array.from({ length: 4 }, () => crockford[randomInt(crockford.length)]).join('');
    const candidate = `MW-${group()}-${group()}`;
    if (psql(`SELECT count(*) FROM ${schema}.orders WHERE tracking_number = '${candidate}';`) === '0') return candidate;
  }
  throw new Error('unknownTrackingNumber found no free Tracking Number');
}

function versionOf(helper: string, value: string): number {
  if (!/^[1-9][0-9]{0,9}$/.test(value)) throw new Error(`${helper} found no guest Order`);
  return Number(value);
}

/** The guest Order's `guest_credential_version` (plan D4; A9). */
export function credentialVersion(trackingNumber: string): number {
  checkedTrackingNumber('credentialVersion', trackingNumber);
  const schema = checkedTarget('credentialVersion');
  return versionOf('credentialVersion', psql(`SELECT guest_credential_version FROM ${schema}.orders`
    + ` WHERE tracking_number = '${trackingNumber}' AND customer_user_id IS NULL;`));
}

/**
 * Increments the guest Order's credential version, as a revocation would (the verifier is unchanged; Ticket 45 owns
 * the real command). Returns the new version.
 */
export function bumpCredentialVersion(trackingNumber: string): number {
  checkedTrackingNumber('bumpCredentialVersion', trackingNumber);
  const schema = checkedTarget('bumpCredentialVersion');
  return versionOf('bumpCredentialVersion', psql(`UPDATE ${schema}.orders`
    + ' SET guest_credential_version = guest_credential_version + 1'
    + ` WHERE tracking_number = '${trackingNumber}' AND customer_user_id IS NULL RETURNING guest_credential_version;`));
}

/**
 * Stands in for Ticket 45's regeneration (as IT-1): copies `donor`'s `$argon2id$` verifier onto `target` and increments
 * `target`'s version in one statement. Afterwards the donor's password opens `target` and `target`'s old one does not.
 * Returns `target`'s new version.
 */
export function rotateGuestCredential(target: string, donor: string): number {
  checkedTrackingNumber('rotateGuestCredential', target);
  checkedTrackingNumber('rotateGuestCredential', donor);
  if (target === donor) throw new Error('rotateGuestCredential needs two different Orders');
  const schema = checkedTarget('rotateGuestCredential');
  return versionOf('rotateGuestCredential', psql(`UPDATE ${schema}.orders t`
    + ' SET guest_password_verifier = d.guest_password_verifier,'
    + ' guest_credential_version = t.guest_credential_version + 1'
    + ` FROM ${schema}.orders d WHERE t.tracking_number = '${target}' AND t.customer_user_id IS NULL`
    + ` AND d.tracking_number = '${donor}' AND d.customer_user_id IS NULL`
    + " AND d.guest_password_verifier LIKE '$argon2id$%' RETURNING t.guest_credential_version;"));
}

/** The run schema's `users` row count (E2E-30-13: a lookup creates no account). */
export function userCount(): number {
  const schema = checkedTarget('userCount');
  const count = psql(`SELECT count(*) FROM ${schema}.users;`);
  if (!/^[0-9]+$/.test(count)) throw new Error('userCount read no count');
  return Number(count);
}

// ───────────────────────────────────────────── Browser stores ─────────────────────────────────────────────

/**
 * `storedText` (web storage and the context's cookies) plus the IndexedDB database names, Cache Storage keys,
 * `history.state` and `location.href`, as one string to scan. The page must be on the site origin.
 */
export async function browserStoreText(page: Page): Promise<string> {
  const stored = await storedText(page);
  const extra = await page.evaluate(async () => {
    const databases = typeof indexedDB?.databases === 'function'
      ? (await indexedDB.databases()).map((database) => database.name ?? '') : [];
    const cacheKeys = typeof caches === 'undefined' ? [] : await caches.keys();
    return { databases, cacheKeys, historyState: JSON.stringify(history.state ?? null), href: location.href };
  });
  return [stored, ...extra.databases, ...extra.cacheKeys, extra.historyState, extra.href].join('\n');
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/**
 * `/track` and `/track/order` locators (plan §7.2–7.3; design `track-order.html` and `order-detail.html`). The Order
 * view reuses Ticket 33's `detailUi` locators.
 */
export function trackingUi(page: Page) {
  const main = page.getByRole('main');
  const view = detailUi(page);
  const alert = main.getByRole('alert');
  return {
    main,
    // Form (plan §7.2).
    formHeading: main.getByRole('heading', { level: 1, name: guestTrackingCopy.title, exact: true }),
    trackingNumber: main.getByLabel(guestTrackingCopy.trackingNumberLabel, { exact: true }),
    password: main.getByLabel(guestTrackingCopy.passwordLabel, { exact: true }),
    inputs: main.locator('input'),
    form: main.locator('form'),
    track: main.getByRole('button', {
      name: new RegExp(`^(${escaped(guestTrackingCopy.submit)}|${escaped(guestTrackingCopy.submitting)})$`),
    }),
    alert,
    alertWith: (text: string) => alert.filter({ hasText: copyText(text) }),
    notice: main.getByText(copyPattern(guestTrackingCopy.accessEnded)),
    lostPassword: main.getByText(copyPattern(guestTrackingCopy.lostPassword)),
    forgotPassword: page.getByRole('link', { name: guestTrackingCopy.forgotPassword }),
    myOrders: main.getByRole('link', { name: guestTrackingCopy.myOrders, exact: true }),
    headerLink: page.getByRole('link', { name: guestTrackingCopy.headerLink, exact: true }),
    // Order view (plan §7.3), from Ticket 33's details page.
    heading: view.heading,
    dateLine: view.dateLine,
    /** The Order's status chip beside the h1, never the refund chip (see `detailUi`). */
    chip: view.chip,
    lines: view.lines,
    line: view.line,
    totals: view.totals,
    disclosure: view.disclosure,
    disclosureSummary: view.disclosureSummary,
    placedTime: view.placedTime,
    trackAnother: main.getByRole('button', { name: guestTrackingCopy.trackAnother, exact: true }),
    tryAgain: main.getByRole('button', { name: guestTrackingCopy.retry, exact: true }),
    loading: main.getByRole('status').filter({ hasText: guestTrackingCopy.loading }),
  };
}
export type TrackingUi = ReturnType<typeof trackingUi>;

/** Links in `main` whose name mentions tracking: the guest "Order placed" view has none (plan 3.3; A2). */
export function mainTrackingLinks(page: Page) {
  return page.getByRole('main').getByRole('link', { name: /track/i });
}

/** My orders' "Ordered as a guest? **Track it here**" link (plan §7.4). */
export function guestPromptLink(page: Page) {
  return page.getByRole('main').getByRole('link', { name: guestTrackingCopy.guestPromptLink, exact: true });
}

// Boolean waits: a failure prints only `what`, never the field value or the page text (a password, Tracking Number or
// recipient). Each read is bounded so the poll, not a hanging read, owns the timeout.
const readTimeout = { timeout: 1_000 };

/** Waits until `field` is empty. */
export async function expectEmptyValue(field: Locator, what: string): Promise<void> {
  await expect.poll(async () => (await field.inputValue(readTimeout).catch(() => null)) === '', { message: what }).toBe(true);
}

/** Waits until the text of `locator` holds `text` (or, with `holds: false`, lacks it). */
export async function expectTextHolds(locator: Locator, text: string, what: string, holds = true): Promise<void> {
  await expect.poll(async () => {
    const shown = await locator.innerText(readTimeout).catch(() => null);
    return shown !== null && shown.includes(text) === holds;
  }, { message: what }).toBe(true);
}

/** Waits until the Order view's h1 is visible and reads exactly `trackingNumber`; the locator never names the value. */
export async function expectTrackingHeading(page: Page, trackingNumber: string, what = 'the tracked Order heading'):
  Promise<void> {
  const { heading } = trackingUi(page);
  await expect(heading, what).toBeVisible();
  await expectTextHolds(heading, trackingNumber, what);
  expect((await heading.innerText()).trim() === trackingNumber, `${what} is exactly the Tracking Number`).toBe(true);
}

/** **Track** is idle: enabled and reading "Track", so the previous outcome (and its password clear) has rendered. */
async function trackIdle(ui: TrackingUi): Promise<void> {
  await expect(ui.track, 'Track is enabled').toBeEnabled();
  await expect(ui.track, 'Track is idle').toHaveText(guestTrackingCopy.submit);
}

/** The lookup response of a submit and, when it is a `204`, the `GET current` response that follows. */
export type TrackAnswer = { lookup: Response; current: Response | null };

/**
 * Waits for hydration of **Track** and for it to be idle (so a previous refusal's password clear cannot land after the
 * fill), fills both fields, presses **Track** and returns the lookup response and, after a `204`, the `GET current`
 * response that follows; after a refusal it waits for **Track** to be idle again. Never prints either value or either
 * response text.
 */
export async function trackOrder(page: Page, trackingNumber: string, password: string): Promise<TrackAnswer> {
  const ui = trackingUi(page);
  await waitForHydration(ui.track);
  await trackIdle(ui);
  await ui.trackingNumber.fill(trackingNumber);
  await ui.password.fill(password);
  const looked = trackingResponseWhere(page, isLookupRequest);
  // Started before the press so a fast read is not missed; settles to null when no read follows a refusal.
  const read = trackingResponseWhere(page, isCurrentRequest).catch(() => null);
  await ui.track.click();
  const lookup = await looked;
  if (lookup.status() !== 204) {
    await trackIdle(ui);
    return { lookup, current: null };
  }
  return { lookup, current: await read };
}

/**
 * A successful lookup (plan C1): the lookup passes `expectOpened` and the `GET current` that followed answers `200` with
 * a body that passes `expectTrackedOrder`, which is returned.
 */
export async function expectTracked(answer: TrackAnswer, stored: StoredOrder, placedAt: string): Promise<TrackedOrder> {
  await expectOpened(answer.lookup);
  expect(answer.current !== null, 'a GET current followed the lookup').toBe(true);
  expect(answer.current!.status(), 'the GET current status').toBe(200);
  expectCorrelatedNoStore(answer.current!, 'GET current');
  return expectTrackedOrder(await answer.current!.json(), stored, { placedAt });
}

/** A refused lookup: the given status, no access cookie set and no `GET current` after it. */
export async function expectRefusedTrack(answer: TrackAnswer, status: number): Promise<void> {
  expect(answer.lookup.status(), 'the lookup status').toBe(status);
  expect((await accessCookiesSet(answer.lookup)).length, 'the refusal sets no access cookie').toBe(0);
  expect(answer.current === null, 'no GET current follows a refusal').toBe(true);
}

/**
 * The page shows the tracked Order `stored` (plan §7.3; A12): on `/track/order`, its Tracking Number as h1, its
 * status chip ("Placed"; Ticket 34's "Confirmed" and Ticket 37's "Cancelled" by the stored status),
 * the date line in Dhaka time when `placedAt` is given, exactly its lines with meta and totals, Delivery and Total, and
 * **Track another order**.
 */
export async function expectTrackedView(page: Page, stored: StoredOrder, placedAt?: string): Promise<void> {
  const ui = trackingUi(page);
  await expect(page).toHaveURL(guestTrackingRoutes.orderPage);
  await expectTrackingHeading(page, stored.trackingNumber);
  await expect(ui.chip).toHaveText(customerStatusText(stored.status as CustomerOrderStatus));
  if (placedAt !== undefined) await expect(ui.dateLine).toHaveText(orderHistoryCopy.placedLine(formatDateTime(placedAt)));
  await expect(ui.lines).toHaveCount(stored.lines.length);
  for (const line of stored.lines) {
    const row = ui.line(line.name);
    await expect(row).toContainText(orderHistoryCopy.lineMeta(line.saleUnit, line.quantity, taka(line.unitPrice)));
    await expect(row).toContainText(taka(line.lineTotal));
  }
  await expect(ui.totals).toHaveText(summaryRow(orderHistoryCopy.delivery, stored.deliveryFee));
  await expect(ui.totals).toHaveText(summaryRow(orderHistoryCopy.total, stored.originalTotal));
  await expect(ui.trackAnother).toBeVisible();
}

/** The empty form on `path` (`/track` by default): the h1, both fields empty, no Order data and no alert. */
export async function expectEmptyForm(page: Page, path: string = guestTrackingRoutes.formPage): Promise<void> {
  const ui = trackingUi(page);
  await expect(page).toHaveURL(path);
  await expect(ui.formHeading).toBeVisible();
  await expectEmptyValue(ui.trackingNumber, 'the Tracking Number field is empty');
  await expectEmptyValue(ui.password, 'the password field is empty');
  await expect(ui.lines, 'no Order data').toHaveCount(0);
  await expect(ui.trackAnother).toHaveCount(0);
}

/** `/track/order` without access (A10): the URL is kept, the form shows in place with the notice and no Order data. */
export async function expectAccessNotice(page: Page): Promise<void> {
  await expectEmptyForm(page, guestTrackingRoutes.orderPage);
  await expect(trackingUi(page).notice).toBeVisible();
}

/**
 * Presses **Track another order** and returns the `DELETE current` response, checked as a `204` that clears the access
 * cookie (`Max-Age=0`); the page then shows the empty `/track` and the context holds no access cookie (C11).
 */
export async function endTracking(page: Page): Promise<Response> {
  const ended = trackingResponseWhere(page, isEndRequest);
  await trackingUi(page).trackAnother.click();
  const response = await ended;
  expect(response.status(), 'the DELETE current status').toBe(204);
  expectCorrelatedNoStore(response, 'DELETE current');
  const cleared = await accessCookiesSet(response);
  expect(cleared.length === 1 && cleared[0].attributes['max-age'] === '0', 'the access cookie is cleared').toBe(true);
  await expectEmptyForm(page);
  expect(await accessCookie(page.context()) === null, 'no access cookie remains').toBe(true);
  return response;
}

/** A guest Order placed through browser checkout, with what the placement exchange carried (never printed). */
export type BrowserPlacement = {
  trackingNumber: string; password: string; placedAt: string; placementId: string; requestId: string; body: PlacementBody;
};

/**
 * Places a guest Order of one `product` (from its category card) to `recipient` through the browser checkout and waits
 * for the "Order placed" view. Returns the Tracking Number, the once-only password, `placedAt`, the sent `placementId`
 * and body (for a replay) and the placement response's `X-Request-ID`.
 */
export async function placeGuestOrderInBrowser(page: Page, categoryId: string, product: { name: string },
  recipient: Recipient): Promise<BrowserPlacement> {
  const ui = checkoutUi(page);
  await openStorefront(page, `/categories/${categoryId}`);
  await addFromCard(storefront(page).card(product.name), product.name);
  await openCart(page);
  await openCheckoutByLink(page);
  await ready(ui);
  await fillRecipient(ui, recipient);
  const answered = placementResponseWhere(page);
  await ui.placeOrder.click();
  const response = await answered;
  const placed = await expectPlacementResponse(response, { status: 201, guest: true });
  await expect(ui.placedHeading).toBeVisible();
  const body = placementBodyOf(response.request())!;
  const requestId = response.headers()['x-request-id'] ?? '';
  expect(requestId.length > 0, 'the placement answer carries an X-Request-ID').toBe(true);
  return {
    trackingNumber: placed.order.trackingNumber, password: placed.guestPassword!, placedAt: placed.order.placedAt,
    placementId: body.placementId, requestId, body,
  };
}
