import { randomBytes, randomUUID } from 'node:crypto';
import {
  expect, type APIRequest, type APIRequestContext, type APIResponse, type Page, type Request, type Response, type Route,
} from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { apiStaff, type ApiSession } from './apiSession';
import { addFromCard, openCart, seedCartProduct, test as cartTest, type QuoteRequestLine } from './cartSupport';
import { createCategory, token as uniqueToken, type ApiActor as CatalogActor } from './catalogSupport';
import {
  checkoutCopy, checkoutUi, csrfToken, expectCheckoutError, openCheckoutByLink, placeGuestOrderInContext, ready, secretForms,
  type PlacementAnswer, type Recipient,
} from './checkoutSupport';
import { word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { capturedMessages, parseCapturedMessage, type CapturedFile } from './notificationStatus';
import { apiUrl, checkedTarget, psql, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 32 (a guest emails the just-displayed Guest Access Password once to the checkout email) end-to-end helpers:
 * the test-owned contract of implementation plan sections 3 and 4 (D2, D5, D6, D10, D11, D13), the Admin setting over an
 * `ApiSession` with a scoped change that always restores, a guest placement that keeps its bound request context, the
 * raw send, capture and outcome-table readers that return booleans, counts and states only, request matchers, the
 * exact UI copy and the page objects of the confirmation action and `/admin/settings`. Independent of production code,
 * so a drift fails here. Not a spec.
 *
 * Privacy: a password, Tracking Number, mobile or email never goes into an assertion message, title or error built here.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The routes of plan D2, D5a and D6 and the Admin page of D13. */
export const guestEmailRoutes = {
  settingsPage: '/admin/settings',
  setting: '/api/admin/settings/guest-password-email',
  options: '/api/checkout/options',
  send: '/api/checkout/guest-orders/password-email',
} as const;

export const sendOutcomes = ['SENT', 'FAILED', 'UNKNOWN'] as const;
export type SendOutcome = typeof sendOutcomes[number];

/** The `200` send answer (plan D10): exactly these keys, sorted. */
export const sendResultKeys = ['commandId', 'outcome', 'replayed'];
export type SendResult = { commandId: string; outcome: SendOutcome; replayed: boolean };

/** The send body (plan D6): exactly these keys. */
export type SendBody = { commandId: string; trackingNumber: string; password: string };

/** The bounded error codes of the send and the setting routes (plan section 4). */
export type GuestEmailErrorCode = 'INVALID_REQUEST' | 'AUTHENTICATION_FAILED' | 'AUTHENTICATION_REQUIRED' | 'ACCESS_DENIED'
  | 'ID_CONFLICT' | 'PASSWORD_EMAIL_UNAVAILABLE' | 'TOO_MANY_ATTEMPTS' | 'PLACEMENT_CONFLICT';

/** The per-Order send cap (plan Q1). */
export const sendCap = 3;

/**
 * The English strings of plan D11 to D13, section 8 and the design (`admin-settings.html`) as the specs read them. The
 * checkout label and hint are `checkoutCopy`'s (one source). `saved` is not pinned by the plan, so specs match it
 * loosely (`savedPattern`).
 */
export const guestEmailCopy = {
  checkoutLabel: checkoutCopy.email,
  checkoutHint: checkoutCopy.emailHint,
  action: 'Email it to me',
  sent: 'We emailed your Tracking Number and password to the address you gave.',
  failed: 'We couldn\'t send the email. Your password still works; copy it before leaving.',
  unknown: 'We couldn\'t confirm the email was sent. Check your inbox; your password still works.',
  unavailable: 'Email isn\'t available for this order now. Copy your password before leaving.',
  tryAgain: checkoutCopy.retry,
  staffHomeLink: 'Store settings',
  settingsHeading: 'Store settings',
  cardHeading: 'Guest order password email',
  checkboxLabel: 'Offer “Email it to yourself” on the order confirmation page',
  checkboxHelp: 'Sent once, immediately, only while the password is on screen. Never retried later. Passwords are never sent by SMS.',
  save: 'Save',
} as const;
/** The settings page's saved status (wording not pinned by the plan). */
export const savedPattern = /saved/i;
/** The Moderator refusal every `/admin` page shows ("Only Admins can …"; the settings wording is not pinned). */
export const adminOnlyPattern = /^Only Admins can /;

// ───────────────────────────────────────────── Synthetic data ─────────────────────────────────────────────

/** A fresh lower-case checkout email on the reserved `example.test` domain, unique to one case. */
export function syntheticCheckoutEmail(): string {
  return `guest.${randomBytes(6).toString('hex')}@example.test`;
}

/** One active Medicine in a fresh Category for a case's Orders: its Category id, the Product and one-unit lines. */
export async function seedGuestEmailProduct(admin: CatalogActor) {
  const category = await createCategory(admin, `Guest email ${uniqueToken()}`);
  const product = await seedCartProduct(admin, category.id, `${word()} email`, '23.00');
  return { categoryId: category.id, product, lines: [{ productId: product.id, quantity: 1 }] as QuoteRequestLine[] };
}
export type GuestEmailProduct = Awaited<ReturnType<typeof seedGuestEmailProduct>>;

// ───────────────────────────────────────────── Admin setting ─────────────────────────────────────────────

/** The setting route over `session`: `read` and `write` send valid requests; `send` any body and content type. */
export function guestEmailSettingApi(session: ApiSession) {
  return {
    read: (token?: string | null) => session.call('GET', guestEmailRoutes.setting, token === undefined ? {} : { token }),
    write: (enabled: unknown, token?: string | null) => session.call('PUT', guestEmailRoutes.setting, {
      data: JSON.stringify({ enabled }), headers: { 'Content-Type': 'application/json' }, ...(token === undefined ? {} : { token }),
    }),
    send: (data: string, contentType = 'application/json') => session.call('PUT', guestEmailRoutes.setting,
      { data, headers: { 'Content-Type': contentType } }),
  };
}

/** Asserts a `200` setting answer: `no-store`, a request id and exactly `{enabled: boolean}`; returns the value. */
export async function expectSettingAnswer(response: APIResponse | Response): Promise<boolean> {
  expect(response.status(), 'the setting status').toBe(200);
  expect(response.headers()['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(response.headers()['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  expect(Object.keys(body), 'setting keys').toEqual(['enabled']);
  expect(typeof body.enabled, 'enabled is a boolean').toBe('boolean');
  return body.enabled as boolean;
}

/** The option's current value, read by an Admin `session`. */
export async function readGuestEmailOption(session: ApiSession): Promise<boolean> {
  return expectSettingAnswer(await guestEmailSettingApi(session).read());
}

/** Sets the option to `enabled` as an Admin `session`; the answer must echo it. */
export async function setGuestEmailOption(session: ApiSession, enabled: boolean): Promise<void> {
  expect(await expectSettingAnswer(await guestEmailSettingApi(session).write(enabled)), 'the saved value').toBe(enabled);
}

/**
 * Runs `body` with the option set to `enabled`: records the prior value, sets it, and restores it in `finally` even
 * when `body` fails. The option is global, so this relies on `workers: 1`.
 */
export async function withGuestEmailOption<T>(session: ApiSession, enabled: boolean, body: () => Promise<T>): Promise<T> {
  const prior = await readGuestEmailOption(session);
  await setGuestEmailOption(session, enabled);
  try {
    return await body();
  } finally {
    await setGuestEmailOption(session, prior);
  }
}

/** A fresh Admin over its own request context, for a whole spec file's `beforeAll`/`afterAll`; the caller disposes both. */
export async function settingAdmin(playwright: { request: APIRequest }): Promise<{ http: APIRequestContext; session: ApiSession }> {
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  const { session } = await apiStaff(http, 'ADMIN');
  return { http, session };
}

/**
 * Pins the option off for a whole spec file that enumerates the guest checkout fields (Ticket 25): `beforeAll` records
 * the prior value and turns it off, `afterAll` restores it and disposes the Admin. `withGuestEmailOption` restores when
 * its body returns, so it cannot span a file. Relies on `workers: 1`.
 */
export function pinGuestEmailOptionOff(suite: Pick<typeof cartTest, 'beforeAll' | 'afterAll'>): void {
  let pinned: { http: APIRequestContext; session: ApiSession; prior: boolean } | null = null;
  suite.beforeAll(async ({ playwright }) => {
    const admin = await settingAdmin(playwright);
    pinned = { ...admin, prior: await readGuestEmailOption(admin.session) };
    await setGuestEmailOption(admin.session, false);
  });
  suite.afterAll(async () => {
    const current = pinned;
    if (current === null) return;
    try {
      await setGuestEmailOption(current.session, current.prior);
    } finally {
      await current.session.dispose();
      await current.http.dispose();
    }
  });
}

/**
 * The `test` of every `@t32` spec: the cart `test` (hydration guard) plus an automatic fixture that turns the option off
 * after each test. Fixture teardown runs even after a timeout, when a `finally` in the body may not.
 */
export const test = cartTest.extend<{ guestEmailOptionReset: void }>({
  guestEmailOptionReset: [async ({ playwright }, use) => {
    await use();
    const admin = await settingAdmin(playwright);
    try {
      await setGuestEmailOption(admin.session, false);
    } finally {
      await admin.session.dispose();
      await admin.http.dispose();
    }
  }, { auto: true }],
});

// ───────────────────────────────────────────── Placement and send ─────────────────────────────────────────────

/** A guest Order placed in a request context that is kept open: it holds the binding cookie and the CSRF token. */
export type BoundGuestOrder = {
  http: APIRequestContext; token: string; trackingNumber: string; password: string; body: PlacementAnswer;
};

/**
 * Like `placeGuestOrderThroughApi`, but keeps the context: places a guest Order of `lines` to `recipient` (with the
 * optional checkout `email`) and returns the open context, its CSRF token, the Tracking Number, the password and the
 * `201` body. Given `{http, token}` it places another Order in that context (same binding, which the server re-sets
 * unchanged) instead of creating one. The caller disposes the context.
 */
export async function placeBoundGuestOrder(playwright: { request: APIRequest }, lines: QuoteRequestLine[],
  recipient: Recipient, options: { email?: string; http?: APIRequestContext; token?: string } = {}): Promise<BoundGuestOrder> {
  const owned = options.http === undefined;
  const http = options.http ?? await playwright.request.newContext({ baseURL: apiUrl });
  try {
    const token = options.token ?? await csrfToken(http);
    const body = await placeGuestOrderInContext(http, token, lines, recipient, options.email);
    return { http, token, trackingNumber: body.order.trackingNumber, password: body.guestPassword!, body };
  } catch (reason) {
    if (owned) await http.dispose();
    throw reason;
  }
}

/** Posts `data` to the send route from `http`, with the CSRF header when `token` is not null. */
export function postPasswordEmail(http: APIRequestContext, token: string | null, data: string,
  contentType = 'application/json'): Promise<APIResponse> {
  return http.post(`${apiUrl}${guestEmailRoutes.send}`, {
    data, failOnStatusCode: false,
    headers: { 'Content-Type': contentType, ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) },
  });
}

/**
 * A raw send from `http` (its cookies: own binding, another guest's, or none): a fresh `commandId` unless given, and any
 * `overrides` added or replacing keys, so a case can also build an invalid body.
 */
export function sendPasswordEmail(http: APIRequestContext, token: string | null,
  fields: Partial<SendBody> & { trackingNumber: string; password: string } & Record<string, unknown>): Promise<APIResponse> {
  return postPasswordEmail(http, token, JSON.stringify({ commandId: randomUUID(), ...fields }));
}

/**
 * Asserts a `200` send answer (plan D10): `no-store`, a request id, exactly `commandId, outcome, replayed`, the
 * expected values, and none of `absent` (password, address, Tracking Number) in the text. Returns the answer.
 */
export async function expectSendResult(response: APIResponse | Response,
  expected: { outcome: SendOutcome; replayed: boolean; commandId?: string }, absent: string[] = []): Promise<SendResult> {
  expect(response.status(), 'the send status').toBe(200);
  expect(response.headers()['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
  expect(response.headers()['x-request-id'] ?? '', 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  const text = await response.text();
  for (const [index, value] of absent.entries()) {
    expect(text.toLowerCase().includes(value.toLowerCase()), `the answer holds no request value ${index}`).toBe(false);
  }
  const body = JSON.parse(text) as SendResult;
  expect(Object.keys(body).sort(), 'send answer keys').toEqual(sendResultKeys);
  if (expected.commandId !== undefined) {
    expect(body.commandId.toLowerCase() === expected.commandId.toLowerCase(), 'commandId is the sent one').toBe(true);
  }
  expect(body.outcome, 'outcome').toBe(expected.outcome);
  expect(body.replayed, 'replayed').toBe(expected.replayed);
  return body;
}

/** A bounded send or setting error: `expectCheckoutError` plus none of `absent` in the text. */
export async function expectGuestEmailError(response: APIResponse | Response, status: number, code: GuestEmailErrorCode,
  absent: string[] = []): Promise<void> {
  const text = await response.text();
  for (const [index, value] of absent.entries()) {
    expect(text.toLowerCase().includes(value.toLowerCase()), `the ${code} answer echoes no request value ${index}`).toBe(false);
  }
  await expectCheckoutError(response, status, code);
}

// ───────────────────────────────────────────── Capture and database ─────────────────────────────────────────────

/** This run's capture directory (Ticket 26), set by the test API setup. */
export function captureDirectory(): string {
  const directory = process.env[testNotificationCaptureVariable] ?? '';
  if (directory === '') throw new Error('The capture directory needs the test API setup');
  return directory;
}

/** The complete capture files in `directory` on the `EMAIL` channel to `recipient` (compared case-insensitively). */
export function passwordEmailsTo(directory: string, recipient: string): CapturedFile[] {
  return capturedMessages(directory).filter((file) => {
    const message = parseCapturedMessage(file);
    return message.channel === 'EMAIL' && message.recipient.toLowerCase() === recipient.toLowerCase();
  });
}

/**
 * The password email capture `file` (plan D8): the exact `EMAIL` capture keys, the checkout `recipient`, a subject with
 * no password form, and a text that holds the display password and the Tracking Number. Booleans only.
 */
export function expectPasswordEmail(file: CapturedFile,
  expected: { recipient: string; password: string; trackingNumber: string }): void {
  const message = parseCapturedMessage(file);
  expect(message.channel, 'the channel').toBe('EMAIL');
  expect(message.recipient.toLowerCase() === expected.recipient.toLowerCase(), 'the email goes to the checkout email').toBe(true);
  expect(secretForms(expected.password).some((form) => (message.subject ?? '').includes(form)), 'the subject holds no password')
    .toBe(false);
  expect(message.text.includes(expected.password), 'the text holds the password').toBe(true);
  expect(message.text.includes(expected.trackingNumber), 'the text holds the Tracking Number').toBe(true);
}

/** The `EMAIL` capture files of this run with a recipient other than `allowed` (any case): must stay empty. */
export function emailsToOthers(directory: string, baseline: Set<string>, allowed: string[]): string[] {
  const lower = allowed.map((value) => value.toLowerCase());
  return capturedMessages(directory).filter((file) => !baseline.has(file.file)).filter((file) => {
    const message = parseCapturedMessage(file);
    return message.channel === 'EMAIL' && !lower.includes(message.recipient.toLowerCase());
  }).map((file) => file.file);
}

const lowerUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The `guest_password_emails` rows of `orderId` (plan D9): the count and the states, oldest first. Never a secret. */
export function sendOutcomeRows(orderId: string): { count: number; states: string[] } {
  const schema = checkedTarget('sendOutcomeRows');
  if (!lowerUuid.test(orderId)) throw new Error('sendOutcomeRows accepts only a lower-case Order id');
  const json = psql(`SELECT json_build_object('count', count(*), 'states', coalesce(json_agg(e.state`
    + ` ORDER BY e.requested_at, e.id), '[]'::json)) FROM ${schema}.guest_password_emails e WHERE e.order_id = '${orderId}';`);
  if (!json) throw new Error('sendOutcomeRows returned no database projection');
  return JSON.parse(json) as { count: number; states: string[] };
}

/** The `orders.guest_email` of the guest Order `orderId` (null when none was given), for the storage checks of plan D3. */
export function storedGuestEmail(orderId: string): string | null {
  const schema = checkedTarget('storedGuestEmail');
  if (!lowerUuid.test(orderId)) throw new Error('storedGuestEmail accepts only a lower-case Order id');
  const json = psql(`SELECT json_build_object('email', o.guest_email) FROM ${schema}.orders o WHERE o.id = '${orderId}';`);
  if (!json) throw new Error('storedGuestEmail found no Order');
  return (JSON.parse(json) as { email: string | null }).email;
}

/** An MD5 of the guest Order's verifier and credential version; equal before and after proves no rotation. */
export function verifierFingerprint(orderId: string): string {
  const schema = checkedTarget('verifierFingerprint');
  if (!lowerUuid.test(orderId)) throw new Error('verifierFingerprint accepts only a lower-case Order id');
  const value = psql(`SELECT md5(o.guest_password_verifier || '|' || o.guest_credential_version) FROM ${schema}.orders o`
    + ` WHERE o.id = '${orderId}';`);
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error('verifierFingerprint found no guest Order');
  return value;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

/** `POST /api/checkout/guest-orders/password-email` on the API origin, for `holdNext`, `loseFirstResponse` and routes. */
export const isPasswordEmailRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && url.pathname === guestEmailRoutes.send;

/** `GET /api/checkout/options` on the API origin. */
export const isCheckoutOptionsRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === guestEmailRoutes.options;

/**
 * Settles when the page's next options read ends: its response (a real or fulfilled answer) or `null` when it failed
 * (aborted). Start it before the navigation so an absence check can wait for the read instead of passing before it.
 */
export function checkoutOptionsSettled(page: Pick<Page, 'on' | 'off'>, timeout = 30_000): Promise<Response | null> {
  return new Promise((resolve, reject) => {
    const matches = (request: Request) => isCheckoutOptionsRequest(new URL(request.url()), request.method());
    const stop = () => {
      clearTimeout(timer);
      page.off('requestfinished', onFinished);
      page.off('requestfailed', onFailed);
    };
    const onFinished = (request: Request) => {
      if (!matches(request)) return;
      stop();
      request.response().then(resolve, reject);
    };
    const onFailed = (request: Request) => {
      if (!matches(request)) return;
      stop();
      resolve(null);
    };
    const timer = setTimeout(() => {
      stop();
      reject(new Error('The checkout options read did not settle'));
    }, timeout);
    page.on('requestfinished', onFinished);
    page.on('requestfailed', onFailed);
  });
}

/** Counts the page's options reads from now on, for the account checkout that must make none. */
export function recordOptionsReads(page: Pick<Page, 'on'>): { count: () => number } {
  let reads = 0;
  page.on('request', (request) => {
    if (isCheckoutOptionsRequest(new URL(request.url()), request.method())) reads += 1;
  });
  return { count: () => reads };
}

/** The next answered send response of the page; start it before the action. */
export function passwordEmailResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => isPasswordEmailRequest(new URL(response.url()), response.request().method()),
    { timeout: 30_000 });
}

/** The send body of a recorded request's text, checked to be exactly the three keys of plan D6. */
export function expectSentBody(text: string | null): SendBody {
  expect(text !== null, 'the send request has a body').toBe(true);
  const body = JSON.parse(text!) as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'send body keys').toEqual(['commandId', 'password', 'trackingNumber']);
  expect(typeof body.commandId === 'string' && lowerUuid.test(body.commandId.toLowerCase()), 'commandId is a UUID').toBe(true);
  return body as SendBody;
}

/**
 * Fulfils a routed send with a `200` of `outcome` (no server send happens), echoing the request's `commandId` and
 * carrying the CORS, `no-store` and request-id headers the real answer has. For UI-only states (E2E-32-11 steps 1-2).
 */
export async function fulfillSendOutcome(route: Route, outcome: SendOutcome, origin: string): Promise<void> {
  const { commandId } = JSON.parse(route.request().postData() ?? '{}') as { commandId?: string };
  await route.fulfill({
    status: 200, contentType: 'application/json',
    headers: {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Cache-Control': 'no-store',
      'X-Request-ID': `synthetic-${outcome.toLowerCase()}`, 'Access-Control-Expose-Headers': 'X-Request-ID',
    },
    body: JSON.stringify({ commandId, outcome, replayed: false }),
  });
}

/** Records the page's send requests (CORS preflights left out): each one's body text, in order. */
export function recordSends(page: Page): { bodies: () => SendBody[]; count: () => number } {
  const texts: (string | null)[] = [];
  page.on('request', (request) => {
    if (isPasswordEmailRequest(new URL(request.url()), request.method())) texts.push(request.postData());
  });
  return { bodies: () => texts.map(expectSentBody), count: () => texts.length };
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** The confirmation's email action and its outcome alert (plan D11). Warn alerts are polite `status` regions. */
export function passwordEmailUi(page: Page) {
  const main = page.getByRole('main');
  const outcome = (text: string) => main.locator('[role="status"], [role="alert"]').filter({ hasText: text });
  return {
    action: main.getByRole('button', { name: guestEmailCopy.action, exact: true }),
    tryAgain: main.getByRole('button', { name: guestEmailCopy.tryAgain, exact: true }),
    sent: outcome(guestEmailCopy.sent),
    failed: outcome(guestEmailCopy.failed),
    unknown: outcome(guestEmailCopy.unknown),
    unavailable: outcome(guestEmailCopy.unavailable),
    /** Any address input on the confirmation (there must be none). */
    addressInputs: main.locator('input[type="email"]'),
  };
}
export type PasswordEmailUi = ReturnType<typeof passwordEmailUi>;

/** `/admin/settings` (plan D13; design `admin-settings.html`, guest-email card only). */
export function guestEmailSettingsUi(page: Page) {
  const main = page.getByRole('main');
  const card = main.locator('section').filter({ has: page.getByRole('heading', { name: guestEmailCopy.cardHeading, exact: true }) });
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: guestEmailCopy.settingsHeading, exact: true }),
    card,
    cards: main.locator('section.card'),
    checkbox: main.getByRole('checkbox', { name: guestEmailCopy.checkboxLabel }),
    help: main.getByText(guestEmailCopy.checkboxHelp, { exact: true }),
    save: main.getByRole('button', { name: guestEmailCopy.save, exact: true }),
    saved: main.getByRole('status').filter({ hasText: savedPattern }),
    alerts: main.getByRole('alert'),
    staffHomeLink: page.getByRole('link', { name: guestEmailCopy.staffHomeLink, exact: true }),
  };
}
export type GuestEmailSettingsUi = ReturnType<typeof guestEmailSettingsUi>;

/**
 * Opens guest `/checkout` with one unit of `product` (from its Category card) in the cart and waits for the page's ready
 * state; the email field is present only when the option read answered on.
 */
export async function openGuestCheckout(page: Page, seeded: Pick<GuestEmailProduct, 'categoryId' | 'product'>): Promise<void> {
  await openStorefront(page, `/categories/${seeded.categoryId}`);
  await addFromCard(storefront(page).card(seeded.product.name), seeded.product.name);
  await openCart(page);
  await openCheckoutByLink(page);
  await ready(checkoutUi(page));
}

/**
 * `openGuestCheckout`, then waits for the page's options read to end, so a check that the email field is absent runs
 * after the answer. Returns that read's response, or `null` when it failed.
 */
export async function openGuestCheckoutAfterOptions(page: Page,
  seeded: Pick<GuestEmailProduct, 'categoryId' | 'product'>): Promise<Response | null> {
  const settled = checkoutOptionsSettled(page);
  settled.catch(() => undefined);
  await openGuestCheckout(page, seeded);
  return settled;
}

/** Asserts an options read answered `200` with `{passwordEmail: false}` (the option off). */
export async function expectOptionsOff(response: Response | null): Promise<void> {
  expect(response, 'the options read answered').not.toBeNull();
  expect(response!.status(), 'the options status').toBe(200);
  expect(JSON.parse(await response!.text()), 'the options body').toEqual({ passwordEmail: false });
}

/**
 * Presses **Email it to me** (or `button`) and returns the first send response; the caller asserts it. Starts the wait
 * before the press so a fast answer is not missed.
 */
export async function pressSend(page: Page, button = passwordEmailUi(page).action): Promise<Response> {
  const answered = passwordEmailResponseWhere(page);
  await button.click();
  return answered;
}
