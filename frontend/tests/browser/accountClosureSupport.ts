import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  expect, type APIRequest, type APIRequestContext, type APIResponse, type Locator, type Page, type Response,
} from '@playwright/test';
import { createTranslator } from 'next-intl';
import { uuidPattern, type RequestMatch } from './accountRecoverySupport';
import { ApiSession, apiStaff, type ApiActor } from './apiSession';
import { AddressApi, expectAddressBook, storedAddresses, syntheticAddress } from './addressSupport';
import {
  accountCartApi, accountCartUi, cartPath, cartUi, loadWithAccountCart, storedAccountCart, type QuoteRequestLine,
} from './cartSupport';
import { cancelledOrder, cancellationRow } from './cancellationSupport';
import type { ActorKind, ApiActor as CatalogActor } from './catalogSupport';
import { cartCheckout, checkoutPath, checkoutUi, storedOrders, syntheticRecipient } from './checkoutSupport';
import { deliveryPerson, answeredWhere, settledGoto, type DeliveryActor } from './dispatchSupport';
import { deliveredOrder, outOrder } from './deliveryOutcomeSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts, type FixtureOrder, type ReviewProducts } from './manualReviewSupport';
import { notificationRowCounts } from './notificationStatus';
import { expectSame } from './orderHistorySupport';
import { ProfileApi, setAccountState, storedProfile } from './profileSupport';
import {
  accountSender, refundableOrder, refundApi, refundRows, reviewBody, syntheticDecisionReason, syntheticRefundReason,
} from './refundSupport';
import { copyText } from './searchSupport';
import { checkedTrackingNumber, orderEventCounts, orderVersion } from './staffOrdersSupport';
import { seedDeliveryOutcome } from './notificationFailureSeeds';
import { registerThroughApi, type Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

// Ticket 46: request Account Closure while finishing existing transactions. Test-owned contract of implementation plan
// sections 4, 8 and 10 (the route, its answer, the copy of section 10 read from `messages/en.json`), the closing
// fixture of the e2e plan (section 5), SQL readers, the R1 fingerprint, request matchers and the
// page objects of `/account/closure`. Not a spec.
//
// Privacy: assertion messages name the step or the key, never a value. Passwords, Tracking Numbers and mobiles are
// synthetic and stay out of messages; secrets are compared as booleans.

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The two endpoints share one route (E1 `POST`, E2 `GET`) and the page that hosts the form and the closing state. */
export const closureRoutes = {
  api: '/api/user/me/closure',
  page: '/account/closure',
  account: '/account',
  orders: '/account/orders',
  profile: '/account/profile',
  addresses: '/account/addresses',
  cart: '/cart',
  checkout: '/checkout',
} as const;

/** The exact keys of the E1 and E2 answer (alphabetical, as `Object.keys(...).sort()` returns them). */
const closureViewKeys = ['openItems', 'requestedAt', 'state'];
/** `CLOSED` (Ticket 47) is the terminal state: E1 answers it when nothing was open, and E2 only in a race window. */
type ClosureState = 'ACTIVE' | 'CLOSURE_REQUESTED' | 'CLOSED';

type ClosureView = { state: ClosureState; requestedAt: string | null; openItems: number };

/** `Cache-Control` holds `no-store` as a token (the answer is private and never cached). */
const noStore = /(^|[\s,])no-store($|[\s,])/;
const requestIdShape = /^[A-Za-z0-9_-]{1,64}$/;

/** Both `no-store` and a correlated `X-Request-ID`, for any answer of the route. */
function expectNoStoreCorrelated(response: APIResponse | Response, what: string): string {
  const headers = response.headers();
  expect(noStore.test(headers['cache-control'] ?? ''), `${what} is no-store`).toBe(true);
  const requestId = headers['x-request-id'] ?? '';
  expect(requestIdShape.test(requestId), `${what} carries an X-Request-ID`).toBe(true);
  return requestId;
}

/** An ISO instant normalized to exactly six fraction digits, so Java's trimmed fractions compare with PostgreSQL's. */
export function microInstant(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  if (!match) throw new Error('not a UTC instant');
  return `${match[1]}.${(match[2] ?? '').padEnd(6, '0').slice(0, 6)}Z`;
}

/** What `expectClosureView` checks: `requestedAt` is `null`, `'present'` (any instant) or the exact instant. */
type ClosureExpectation = { state: ClosureState; openItems: number; requestedAt?: null | 'present' | string };

/**
 * Asserts an E1 or E2 answer (status `200`): exactly the three keys, the state, the open count, `requestedAt` as
 * expected (`null` while ACTIVE and for a state set by SQL), no-store and a request id. Returns the view.
 */
export async function expectClosureView(response: APIResponse | Response, expected: ClosureExpectation): Promise<ClosureView> {
  expect(response.status(), 'the closure answer status').toBe(200);
  expectNoStoreCorrelated(response, 'the closure answer');
  const body = await response.json() as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'the closure view keys').toEqual(closureViewKeys);
  expect(body.state, 'the closure state').toBe(expected.state);
  expect(typeof body.openItems === 'number' && Number.isInteger(body.openItems) && body.openItems >= 0,
    'openItems is a non-negative integer').toBe(true);
  expect(body.openItems, 'the open item count').toBe(expected.openItems);
  const requested = expected.requestedAt ?? (expected.state === 'ACTIVE' ? null : 'present');
  if (requested === null) {
    expect(body.requestedAt, 'requestedAt is null').toBeNull();
  } else {
    expect(typeof body.requestedAt === 'string', 'requestedAt is an instant').toBe(true);
    expect(() => microInstant(body.requestedAt as string), 'requestedAt is a UTC instant').not.toThrow();
    if (requested !== 'present') expect(microInstant(body.requestedAt as string), 'requestedAt').toBe(microInstant(requested));
  }
  return body as unknown as ClosureView;
}

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

const englishMessages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as
  Record<string, unknown>;
type Translate = (key: string, values?: Record<string, string | number>) => string;

/** next-intl's translator over one namespace of `messages/en.json`: a missing key throws, so a spec fails at its first read. */
function translator(namespace: string): Translate {
  return createTranslator({
    locale: 'en', messages: englishMessages as never, namespace: namespace as never,
    onError: (error) => { throw error; },
  }) as unknown as Translate;
}

const closureText = () => translator('closure');

/** The page's copy (implementation plan section 10), read lazily so a spec fails at its first read of a missing key. */
export const closureCopy = {
  get title() { return closureText()('title'); },
  get loading() { return closureText()('loading'); },
  get noNewOrders() { return closureText()('noNewOrders'); },
  openWork: (count: number) => closureText()('openWork', { count }),
  /** The third bullet (Ticket 47): `0` reads "straight away", any other count "When they finish …". */
  deletion: (count: number) => closureText()('deletion', { count }),
  get password() { return closureText()('password'); },
  get submit() { return closureText()('submit'); },
  get submitting() { return closureText()('submitting'); },
  get passwordRequired() { return closureText()('passwordRequired'); },
  get passwordInvalid() { return closureText()('passwordInvalid'); },
  requested: (count: number) => closureText()('requested', { count }),
  get viewOpen() { return closureText()('viewOpen'); },
  get retry() { return closureText()('retry'); },
  /** The link on `/account` (the namespace `account`). */
  get closeAccount() { return translator('account')('closeAccount'); },
  get tooManyAttempts() { return translator('errors')('tooManyAttempts'); },
  get genericError() { return translator('errors')('genericError'); },
  get accessDenied() { return translator('errors')('accessDenied'); },
  /** The sign-in refusal after closure (an unknown account and a closed one answer alike). */
  get authenticationFailed() { return translator('errors')('authenticationFailed'); },
  /** The success notice on `/` after an immediate completion (Ticket 47). */
  get accountClosed() { return translator('home')('accountClosed'); },
  /** The sign-in page's notice after a deferred completion or a lost answer (the existing expire path). */
  get sessionExpired() { return translator('signIn')('sessionExpired'); },
  /** The profile and address warning "Your account is closing." (existing). */
  get accountClosing() { return translator('errors')('accountClosing'); },
  get cartClosing() { return translator('cart')('closing'); },
  get checkoutClosing() { return translator('checkout')('closing'); },
  get placeOrder() { return translator('checkout')('placeOrder'); },
  /** Existing profile and address-book labels the stale-tab cases drive (read from the same file). */
  get profileFullName() { return translator('profile')('fullName'); },
  get profileSave() { return translator('profile')('saveChanges'); },
  address: {
    get add() { return translator('addresses')('add'); },
    get edit() { return translator('addresses')('edit'); },
    get label() { return translator('addresses')('label'); },
    get name() { return translator('addresses')('recipientName'); },
    get mobile() { return translator('addresses')('mobile'); },
    get line() { return translator('addresses')('addressLine'); },
    get city() { return translator('addresses')('city'); },
    get save() { return translator('addresses')('save'); },
  },
  /** The Admin profile card's account state label (existing). */
  get adminClosing() { return translator('adminProfiles')('accountStates.CLOSURE_REQUESTED'); },
};

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

/** `column` as a UTC ISO instant with microseconds and `Z`, as SQL text. */
function instantSql(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

type StoredClosure = { accountState: ClosureState; closureRequestedAt: string | null };

/** `users.account_state` and `users.closure_requested_at` (microseconds, UTC) of a synthetic User. */
export function closureState(username: string): StoredClosure {
  const schema = checkedTarget('closureState', username);
  const row = psql(`SELECT json_build_object('accountState', u.account_state, 'closureRequestedAt',`
    + ` ${instantSql('u.closure_requested_at')}) FROM ${schema}.users u WHERE u.username = '${username}';`);
  if (!row) throw new Error('closureState found no User');
  return JSON.parse(row) as StoredClosure;
}

/** The `security_audit_events` rows of a User as a count per event type (`{}` when none). */
function auditCount(username: string): Record<string, number> {
  const schema = checkedTarget('auditCount', username);
  const row = psql(`SELECT coalesce(json_object_agg(t.event_type, t.n), '{}'::json) FROM (SELECT e.event_type, count(*) AS n`
    + ` FROM ${schema}.security_audit_events e JOIN ${schema}.users u ON u.id = e.subject_user_id`
    + ` WHERE u.username = '${username}' GROUP BY e.event_type) t;`);
  return JSON.parse(row || '{}') as Record<string, number>;
}

/**
 * Everything a closure request must leave unchanged (e2e plan section 4, R1): the profile row (without the account
 * state), the saved addresses, the account cart, every Order of the Customer with its status, version, lines and
 * money, the refund and cancellation rows, the outbox counts and the audit counts. Only `users.account_state` and
 * `users.closure_requested_at` may change, so they are not part of it. `skip` leaves named Tracking Numbers out, for a
 * case that changes one Order on purpose (the allowed cancellation).
 */
export function closureFingerprint(username: string, skip: string[] = []): Record<string, unknown> {
  const { accountState: _state, ...profile } = storedProfile(username);
  void _state;
  const orders: Record<string, unknown> = {};
  for (const order of storedOrders({ customer: username })) {
    if (skip.includes(order.trackingNumber)) continue;
    orders[order.trackingNumber] = {
      order, version: orderVersion(order.trackingNumber), refunds: refundRows(order.trackingNumber),
      cancellation: cancellationRow(order.trackingNumber), events: orderEventCounts(order.trackingNumber),
      notifications: notificationRowCounts(order.trackingNumber),
    };
  }
  return { profile, addresses: storedAddresses(username), cart: storedAccountCart(username), orders, audit: auditCount(username) };
}

/** Deep equality asserted as a boolean (a failure prints `what` and neither side), as the R1 check of this ticket. */
export function expectFingerprint(actual: Record<string, unknown>, expected: Record<string, unknown>, what: string): void {
  expectSame(actual, expected, what);
}

// ───────────────────────────────────────────── Fixture ─────────────────────────────────────────────

/** What `closingFixture` needs from the Playwright fixtures of the spec (`api`, `actors` and `playwright`). */
type FixtureContext = {
  api: APIRequestContext;
  actors: (kind: ActorKind) => Promise<CatalogActor>;
  playwright: { request: APIRequest };
};

/**
 * The Customer K of the e2e plan section 5, built through the real API and left ACTIVE with its open work: `placed`
 * (Placed), `refundable` (Delivered, collected at the total, with a pending refund request by K), `cancelled`
 * (cancelled before collection) and `settled` (Delivered and collected, no request): `openItems` is 2. With
 * `extended`, also `placed2` (a second Placed Order) and `out` (Out for delivery): `openItems` is 4. K also has a saved
 * address, an account cart of two lines (seeded after the Orders, because a placement empties the cart) and a guest
 * Order `guest` placed signed out with K's mobile as the recipient mobile (never counted). Every Order is built before
 * the request, because a closing account cannot place.
 */
type ClosingFixture = {
  k: Customer; session: ApiSession; auth: ProfileApi; products: ReviewProducts;
  mod: ApiActor; d1: DeliveryActor;
  placed: FixtureOrder; refundable: FixtureOrder; cancelled: FixtureOrder; settled: FixtureOrder;
  placed2: FixtureOrder | null; out: FixtureOrder | null;
  guest: FixtureOrder & { password: string };
  cartLines: QuoteRequestLine[];
  address: { id: string };
  openItems: number;
};

export async function closingFixture(context: FixtureContext, options: { extended?: boolean; customer?: Customer } = {}):
  Promise<ClosingFixture> {
  const { api, playwright } = context;
  const products = await seedReviewProducts(await context.actors('admin'), 'Closure');
  const k = options.customer ?? await registerThroughApi(api);
  const session = await ApiSession.signIn(k);
  const auth = ProfileApi.forUser(api, k);
  const mod = await apiStaff(api, 'MODERATOR');
  const d1 = await deliveryPerson(api);

  const placed = await plainOrder(api, k, products);
  const refundableBase = await plainOrder(api, k, products);
  const collected = await refundableOrder(mod.session, refundableBase, d1);
  const reason = syntheticRefundReason();
  await accountSender(session)(refundableBase, reason, {
    paid: collected.amount, refunded: '0.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason },
  });
  const cancelled = await cancelledOrder(auth, await plainOrder(api, k, products));
  const settled = await plainOrder(api, k, products);
  await refundableOrder(mod.session, settled, d1);
  const extended = options.extended === true;
  const placed2 = extended ? await plainOrder(api, k, products) : null;
  const out = extended ? await outOrder(mod.session, await plainOrder(api, k, products), d1) : null;

  const created = await AddressApi.forUser(api, k).create(syntheticAddress({ isDefault: true }));
  const book = await expectAddressBook(created, 201);
  const cartLines = [{ productId: products.flagged.id, quantity: 1 }, { productId: products.plain.id, quantity: 2 }];
  await accountCartApi(api, k).seed(cartLines);
  const guest = await guestReviewOrder(playwright, 'plain', products, syntheticRecipient({ mobile: k.mobile }));

  const fixture: ClosingFixture = {
    k, session, auth, products, mod, d1, placed, refundable: refundableBase, cancelled, settled, placed2, out, guest,
    cartLines, address: { id: book.items[0].id }, openItems: extended ? 4 : 2,
  };
  expect(closureState(k.username), 'K starts ACTIVE with no request time').toEqual({ accountState: 'ACTIVE', closureRequestedAt: null });
  expect(storedAccountCart(k.username).lines.length, 'K has a saved cart of two lines').toBe(2);
  return fixture;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

/** `POST /api/user/me/closure` on the API origin, for `holdNext` and the response waiters. */
const isClosureRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && url.pathname === closureRoutes.api;
/** `GET /api/user/me/closure` on the API origin. */
const isClosureRead: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === closureRoutes.api;

/** The next answered (not `401`) closure request of the page; start it before the action. */
function closureRequestResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isClosureRequest);
}
/** The next answered (not `401`) closure read of the page; start it before the action. */
function closureReadResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isClosureRead);
}

/** The closure `POST`s a page sent (any answer): count them with a recorder, never by body text. */
export function countClosureCalls(calls: { method: string; path: string; status: number | null }[],
  method: 'GET' | 'POST'): number {
  return calls.filter((call) => call.method === method && call.path === closureRoutes.api && call.status !== 401).length;
}

// ───────────────────────────────────────────── Page objects ─────────────────────────────────────────────

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The `/account/closure` page (B-UI2 to B-UI6) by role and accessible name. */
export function closureUi(page: Page) {
  const main = page.getByRole('main');
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: closureCopy.title, exact: true }),
    loading: main.getByText(copyText(closureCopy.loading)),
    noNewOrders: main.getByText(copyText(closureCopy.noNewOrders)),
    openWork: (count: number) => main.getByText(copyText(closureCopy.openWork(count))),
    deletion: (count: number) => main.getByText(copyText(closureCopy.deletion(count))),
    /** The closing bullets (`closure.noNewOrders`, `closure.openWork`, `closure.deletion`), read before the form. */
    bullets: main.locator('ul.closure-points li'),
    password: main.getByLabel(closureCopy.password, { exact: true }),
    submit: main.getByRole('button', {
      name: new RegExp(`^(${escaped(closureCopy.submit)}|${escaped(closureCopy.submitting)})$`),
    }),
    /** The closing warning: a polite status region (the page focuses it). */
    requested: (count: number) => main.getByRole('status').filter({ hasText: copyText(closureCopy.requested(count)) }),
    viewOpen: main.getByRole('link', { name: closureCopy.viewOpen, exact: true }),
    retry: main.getByRole('button', { name: closureCopy.retry, exact: true }),
    alerts: main.getByRole('alert'),
    alert: (text: string) => main.getByRole('alert').filter({ hasText: copyText(text) }),
    /** Anything the page shows as the form: the field and the button. */
    form: main.locator('form'),
  };
}

/** The **Close account** link on `/account` (a Customer only). */
export function closeAccountLink(page: Page): Locator {
  return page.getByRole('main').getByRole('link', { name: closureCopy.closeAccount, exact: true });
}

/** Opens (or reloads) `/account/closure` for the signed-in page with the E2 read awaited; settled loads only. */
export async function reopenClosure(page: Page): Promise<Response> {
  await page.waitForLoadState('networkidle');
  const read = closureReadResponseWhere(page);
  await settledGoto(page, closureRoutes.page);
  return read;
}

/** Types `password` and presses **Close my account**; returns the next answered request of the route. */
export async function closeInPage(page: Page, password: string): Promise<Response> {
  const ui = closureUi(page);
  await ui.password.fill(password);
  const answered = closureRequestResponseWhere(page);
  await ui.submit.click();
  return answered;
}

// ───────────────────────────────────────────── Closing state of the account pages ─────────────────────────────────────────────

/**
 * `/account/profile` of a closing account (B-UI5): "Your account is closing." is shown, every input is disabled or
 * read-only and **Save changes** is not enabled. A settled load.
 */
export async function expectProfileClosing(page: Page): Promise<void> {
  await settledGoto(page, closureRoutes.profile);
  const main = page.getByRole('main');
  await expect(page.getByLabel(closureCopy.profileFullName)).toBeVisible();
  await expect(main.getByText(copyText(closureCopy.accountClosing)).first(), 'the closing warning').toBeVisible();
  expect(await main.locator('input').evaluateAll((inputs) =>
    inputs.filter((input) => !(input as HTMLInputElement).disabled && !(input as HTMLInputElement).readOnly).length),
  'every input is disabled or read-only').toBe(0);
  await expect(main.getByRole('button', { name: closureCopy.profileSave, exact: true, disabled: false })).toHaveCount(0);
}

/** `/account/addresses` of a closing account: the list is read, with no **Add address** and no **Edit**. A settled load. */
export async function expectAddressesClosing(page: Page): Promise<void> {
  await settledGoto(page, closureRoutes.addresses);
  const main = page.getByRole('main');
  await expect(main.locator('.address-card').first(), 'the saved address is listed').toBeVisible();
  await expect(main.getByText(copyText(closureCopy.accountClosing)).first(), 'the closing warning').toBeVisible();
  await expect(main.getByRole('button', { name: closureCopy.address.add, exact: true })).toHaveCount(0);
  await expect(main.getByRole('button', { name: closureCopy.address.edit, exact: true })).toHaveCount(0);
}

/**
 * `/cart` of a closing account: `cart.closing`, the saved lines shown with every stepper and **Remove** disabled, no
 * link to checkout. A settled load.
 */
export async function expectCartClosing(page: Page, productNames: string[]): Promise<void> {
  await loadWithAccountCart(page, () => page.goto(cartPath));
  const ui = cartUi(page);
  await expect(accountCartUi(page).closing, 'the closing notice').toBeVisible();
  for (const name of productNames) {
    await expect(ui.line(name), 'a saved line is shown').toHaveCount(1);
    for (const control of [ui.increase(name), ui.decrease(name), ui.remove(name)]) {
      await expect(control, 'a line control is disabled').toBeDisabled();
    }
  }
  await expect(cartCheckout(page).checkout, 'no link to checkout').toHaveCount(0);
}

/** `/checkout` of a closing account: `checkout.closing` and **Place order** disabled. A settled load. */
export async function expectCheckoutClosing(page: Page): Promise<void> {
  await loadWithAccountCart(page, () => page.goto(checkoutPath));
  const ui = checkoutUi(page);
  await expect(ui.heading).toBeVisible();
  await expect(ui.text(closureCopy.checkoutClosing), 'the closing notice').toBeVisible();
  await expect(ui.placeOrder, 'Place order is disabled').toBeDisabled();
}

// ───────────────────────────────────────────── Field errors ─────────────────────────────────────────────

/** A field's error (B-UI2): the input is marked invalid and described by `message`. */
export async function expectFieldError(input: Locator, message: string): Promise<void> {
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveAccessibleDescription(message);
}

// ───────────────────────────────────────────── Ticket 47: completion ─────────────────────────────────────────────
//
// Ticket 47 completes the closure: with nothing open E1 answers `CLOSED` at once, otherwise the sweep completes the
// account when its last open item resolves. After completion the username is `closed:<32 hex of the id>` (C4), which
// `checkedTarget` refuses and no `WHERE u.username = …` reader can match, so **every reader a case uses after
// completion is keyed by the User id**, read before the request (`storedProfile(username).id`) and guarded by
// `uuidPattern`. Privacy: a reader reports presence booleans and counts, never a stored value.

/** This run's schema, checked after `userId` is checked to be a UUID, before any SQL runs; `helper` names the caller. */
function checkedUserSchema(helper: string, userId: string): string {
  if (!uuidPattern.test(userId)) throw new Error(`${helper} accepts only a UUID user id`);
  return checkedTarget(helper);
}

/** `users.account_state`, `closure_requested_at` and the Ticket 47 `closed_at` (microseconds, UTC) of a User. */
type StoredClosureById = StoredClosure & { closedAt: string | null };

/** The id of a synthetic User (read while the username is still the registered one), as the id-keyed readers need it. */
export function userIdOf(username: string): string {
  const { id } = storedProfile(username);
  if (!uuidPattern.test(id)) throw new Error('userIdOf found no UUID id');
  return id;
}

/** `closureState` keyed by id (it still answers after the username became `closed:<hex>`), with `closed_at`. */
export function closureStateById(userId: string): StoredClosureById {
  const schema = checkedUserSchema('closureStateById', userId);
  const row = psql(`SELECT json_build_object('accountState', u.account_state, 'closureRequestedAt',`
    + ` ${instantSql('u.closure_requested_at')}, 'closedAt', ${instantSql('u.closed_at')})`
    + ` FROM ${schema}.users u WHERE u.id = '${userId}'::uuid;`);
  if (!row) throw new Error('closureStateById found no User');
  return JSON.parse(row) as StoredClosureById;
}

/** `activeSessionCount` keyed by id. */
export function activeSessionCountById(userId: string): number {
  const schema = checkedUserSchema('activeSessionCountById', userId);
  const value = psql(`SELECT count(*) FROM ${schema}.user_sessions s WHERE s.user_id = '${userId}'::uuid`
    + ' AND s.revoked_at IS NULL;');
  if (!/^[0-9]+$/.test(value)) throw new Error('activeSessionCountById found no count');
  return Number(value);
}

/** `sessionStates` keyed by id: each session's `revoked_reason` (`active` when not revoked), oldest first. */
export function sessionStatesById(userId: string): string[] {
  const schema = checkedUserSchema('sessionStatesById', userId);
  const lines = psql(`SELECT coalesce(s.revoked_reason, 'active') FROM ${schema}.user_sessions s`
    + ` WHERE s.user_id = '${userId}'::uuid ORDER BY s.created_at, s.id;`);
  return lines === '' ? [] : lines.split(/\r?\n/);
}

/** The total `outbox_events` rows of the run: a completion must add none (R4), so compare before and after. */
export function outboxRowCount(): number {
  const schema = checkedTarget('outboxRowCount');
  const value = psql(`SELECT count(*) FROM ${schema}.outbox_events;`);
  if (!/^[0-9]+$/.test(value)) throw new Error('outboxRowCount found no count');
  return Number(value);
}

/**
 * What completion removes from one User (C4), as presence booleans and counts. After completion every flag is `false`
 * and every count `0` (`removedAfterCompletion`); `usernameForm` is `pseudonym` for `closed:<32 hex of the id>`, `other`
 * for any other username (an account with staff history keeps its own, C14).
 */
type RemovedData = {
  hasMobile: boolean; hasEmail: boolean; hasFullName: boolean; hasDateOfBirth: boolean;
  usernameForm: 'pseudonym' | 'other'; passwordRetired: boolean;
  savedAddresses: number; addressChanges: number; attemptLimitRows: number; cartLines: number; cartMerges: number;
  activeSessions: number; liveRecoveryCodes: number;
};

/** The `removedData` of a completed account whose username was pseudonymised. */
export const removedAfterCompletion: RemovedData = {
  hasMobile: false, hasEmail: false, hasFullName: false, hasDateOfBirth: false, usernameForm: 'pseudonym',
  passwordRetired: true, savedAddresses: 0, addressChanges: 0, attemptLimitRows: 0, cartLines: 0, cartMerges: 0,
  activeSessions: 0, liveRecoveryCodes: 0,
};

/** The SQL of `removedData`; exported so a unit test can check it names every table of C4 and nothing else. */
export function removedDataSql(schema: string, userId: string): string {
  const count = (table: string) => `(SELECT count(*) FROM ${schema}.${table} x WHERE x.user_id = u.id)`;
  return `SELECT json_build_object('hasMobile', u.mobile IS NOT NULL, 'hasEmail', u.email IS NOT NULL,`
    + ` 'hasFullName', u.full_name IS NOT NULL, 'hasDateOfBirth', u.date_of_birth IS NOT NULL,`
    + ` 'usernameForm', CASE WHEN u.username = 'closed:' || replace(u.id::text, '-', '') THEN 'pseudonym' ELSE 'other' END,`
    + ` 'passwordRetired', u.password_hash = '!closed', 'savedAddresses', ${count('saved_addresses')},`
    + ` 'addressChanges', ${count('saved_address_changes')}, 'attemptLimitRows', ${count('current_password_attempt_limits')},`
    + ` 'cartLines', ${count('cart_lines')}, 'cartMerges', ${count('cart_merges')},`
    + ` 'activeSessions', (SELECT count(*) FROM ${schema}.user_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL),`
    + ` 'liveRecoveryCodes', (SELECT count(*) FROM ${schema}.account_recovery_checks c WHERE c.target_user_id = u.id`
    + ` AND c.code_hash IS NOT NULL)) FROM ${schema}.users u WHERE u.id = '${userId}'::uuid;`;
}

/** What completion removes from `userId` (C4), keyed by id. Compare with `removedAfterCompletion`; never prints a value. */
export function removedData(userId: string): RemovedData {
  const schema = checkedUserSchema('removedData', userId);
  const row = psql(removedDataSql(schema, userId));
  if (!row) throw new Error('removedData found no User');
  return JSON.parse(row) as RemovedData;
}

/** One `ACCOUNT_CLOSED` audit row: `hasSession` is false for a completion (no session of its own). */
type CompletionAudit = { occurredAt: string; hasSession: boolean };

/** The `ACCOUNT_CLOSED` rows of `userId`, oldest first: exactly one after a completion, however often it is replayed. */
export function completionAudits(userId: string): CompletionAudit[] {
  const schema = checkedUserSchema('completionAudits', userId);
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('occurredAt', ${instantSql('e.occurred_at')},`
    + ` 'hasSession', e.session_id IS NOT NULL) ORDER BY e.occurred_at, e.id), '[]'::json)`
    + ` FROM ${schema}.security_audit_events e WHERE e.subject_user_id = '${userId}'::uuid`
    + ` AND e.event_type = 'ACCOUNT_CLOSED';`);
  return JSON.parse(rows || '[]') as CompletionAudit[];
}

/** What `retainedEvidence` reads: `skip` leaves Tracking Numbers out, `allowEmpty` accepts an empty Order set. */
type EvidenceOptions = { skip?: string[]; allowEmpty?: boolean };

/**
 * The SQL of `retainedEvidence`: one JSON object keyed by Tracking Number whose value holds the Order row, its lines,
 * revisions, status changes, reviews, assignments, collections, refund requests, refunds, cancellation rows and outbox
 * rows. Every Tracking Number of `skip` is checked before it is quoted.
 */
export function retainedEvidenceSql(schema: string, userId: string, options: EvidenceOptions = {}): string {
  const skipped = (options.skip ?? []).map((trackingNumber) => checkedTrackingNumber('retainedEvidence', trackingNumber));
  const rows = (table: string, order: string) => `(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY ${order}), '[]'::jsonb)`
    + ` FROM ${schema}.${table} x WHERE x.order_id = o.id)`;
  const parts = [
    `'order', to_jsonb(o)`,
    `'lines', ${rows('order_lines', 'x.line_number')}`,
    `'revisions', ${rows('order_revisions', 'x.revision_number')}`,
    `'revisionLines', ${rows('order_revision_lines', 'x.revision_number, x.line_number')}`,
    `'statusChanges', ${rows('order_status_changes', 'x.order_version, x.id')}`,
    `'reviews', ${rows('order_reviews', 'x.order_version, x.id')}`,
    `'assignments', ${rows('order_assignments', 'x.order_version, x.id')}`,
    `'collections', ${rows('cod_collections', 'x.recorded_at, x.id')}`,
    `'refundRequests', ${rows('refund_requests', 'x.requested_at, x.id')}`,
    `'refunds', ${rows('refunds', 'x.recorded_at, x.id')}`,
    `'cancellationRequests', ${rows('cancellation_requests', 'x.requested_at, x.id')}`,
    `'cancellationNotes', ${rows('cancellation_request_notes', 'x.noted_at, x.id')}`,
    `'outbox', ${rows('outbox_events', 'x.created_at, x.id')}`,
  ];
  const exclusion = skipped.length === 0 ? '' : ` AND o.tracking_number NOT IN (${skipped.map((n) => `'${n}'`).join(', ')})`;
  return `SELECT coalesce(jsonb_object_agg(o.tracking_number, jsonb_build_object(${parts.join(', ')})), '{}'::jsonb)`
    + ` FROM ${schema}.orders o WHERE o.customer_user_id = '${userId}'::uuid${exclusion};`;
}

/**
 * The C5 fingerprint of the Orders `userId` placed, keyed by Tracking Number, read by id so it still works after
 * completion. It **refuses an empty Order set unless `allowEmpty` is set**, so `{}` compared with `{}` cannot pass.
 * Delivery rows are left out, as the notification worker writes them every 0.5 s. Read the "before"
 * value ahead of the resolving staff action with that Order in `skip` (e2e plan section 5).
 */
export function retainedEvidence(userId: string, options: EvidenceOptions = {}): Record<string, unknown> {
  const schema = checkedUserSchema('retainedEvidence', userId);
  const evidence = JSON.parse(psql(retainedEvidenceSql(schema, userId, options)) || '{}') as Record<string, unknown>;
  if (Object.keys(evidence).length === 0 && options.allowEmpty !== true) {
    throw new Error('retainedEvidence found no Order: an empty comparison proves nothing (pass allowEmpty to accept it)');
  }
  return evidence;
}

/** Waits (polling, never a fixed sleep) until `userId` is `CLOSED`; returns the stored state. The sweep run's trigger. */
export async function awaitClosed(userId: string, timeout = 90_000): Promise<StoredClosureById> {
  await expect.poll(() => closureStateById(userId).accountState, { message: 'the account is completed by the sweep', timeout })
    .toBe('CLOSED');
  return closureStateById(userId);
}

/**
 * The control account of a negative sweep assertion (e2e plan section 4): a fresh Customer K2 closing by SQL with
 * nothing open, created **after** the trigger and polled to `CLOSED`, which proves a pass ran after the trigger. A
 * control is created per assertion and never reused. Returns K2's id.
 */
export async function controlAccountClosed(context: Pick<FixtureContext, 'api'>): Promise<string> {
  const k2 = await registerThroughApi(context.api);
  const id = userIdOf(k2.username);
  setAccountState(k2.username, 'CLOSURE_REQUESTED');
  await awaitClosed(id);
  return id;
}

/** Asserts the answer of E1 for an immediate completion: `200 {"state":"CLOSED","requestedAt":…,"openItems":0}`. */
export function expectClosedAnswer(response: APIResponse | Response): Promise<ClosureView> {
  return expectClosureView(response, { state: 'CLOSED', openItems: 0 });
}

/**
 * Asserts a stored completion by id: `CLOSED`, `closed_at` set, `closure_requested_at` kept, every C4 removal done (which
 * includes no live session) and exactly one `ACCOUNT_CLOSED` audit row. Returns the stored state.
 */
export function expectCompleted(userId: string): StoredClosureById {
  const stored = closureStateById(userId);
  expect(stored.accountState, 'the stored state is CLOSED').toBe('CLOSED');
  expect(stored.closedAt !== null && stored.closureRequestedAt !== null, 'closed_at is set and the request time kept').toBe(true);
  expect(removedData(userId), 'completion removed the profile, addresses, cart and live credentials')
    .toEqual(removedAfterCompletion);
  expect(completionAudits(userId).length, 'one ACCOUNT_CLOSED audit row').toBe(1);
  return stored;
}

// ───────────────────────────────────────────── Ticket 47: fixtures ─────────────────────────────────────────────

/** The accounts and Orders every Ticket 47 fixture shares (the `closingFixture` base without its Order kinds). */
type CompletionBase = {
  k: Customer; userId: string; session: ApiSession; auth: ProfileApi; products: ReviewProducts;
  mod: ApiActor; d1: DeliveryActor; cartLines: QuoteRequestLine[]; addressIds: string[];
};

async function completionBase(context: FixtureContext, kind: string): Promise<CompletionBase> {
  const { api } = context;
  const products = await seedReviewProducts(await context.actors('admin'), `Closure ${kind}`);
  const k = await registerThroughApi(api);
  return {
    k, userId: userIdOf(k.username), session: await ApiSession.signIn(k), auth: ProfileApi.forUser(api, k), products,
    mod: await apiStaff(api, 'MODERATOR'), d1: await deliveryPerson(api), cartLines: [], addressIds: [],
  };
}

/** Three saved addresses (with change-log rows) and a two-line account cart, seeded after the Orders (a placement empties the cart). */
async function savedData(context: FixtureContext, base: CompletionBase): Promise<void> {
  const addresses = AddressApi.forUser(context.api, base.k);
  let book = await expectAddressBook(await addresses.create(syntheticAddress({ isDefault: true })), 201);
  book = await expectAddressBook(await addresses.create(syntheticAddress()), 201);
  book = await expectAddressBook(await addresses.create(syntheticAddress()), 201);
  base.addressIds = book.items.map((item) => item.id);
  base.cartLines = [{ productId: base.products.flagged.id, quantity: 1 }, { productId: base.products.plain.id, quantity: 2 }];
  await accountCartApi(context.api, base.k).seed(base.cartLines);
}

/** A Delivered and collected Order whose Customer asked for a refund, which staff then rejected (`REJECTED` request). */
async function rejectedOrder(base: CompletionBase, context: FixtureContext): Promise<FixtureOrder> {
  const order = await plainOrder(context.api, base.k, base.products);
  const collected = await refundableOrder(base.mod.session, order, base.d1);
  const reason = syntheticRefundReason();
  await accountSender(base.session)(order, reason, {
    paid: collected.amount, refunded: '0.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason },
  });
  const answer = await refundApi(base.mod.session).review(order.orderId,
    reviewBody({ version: orderVersion(order.trackingNumber), outcome: 'REJECT', reason: syntheticDecisionReason() }));
  expect(answer.status(), 'staff rejected the refund request').toBe(200);
  return order;
}

/**
 * Ticket 47 fixture of cases that wait (e2e plan section 5): Customer K with `refundable` (Delivered, collected at the
 * exact total, a `PENDING_REVIEW` refund request), `uncollected` (Delivered, no collection) and the retained `settled`
 * (Delivered and collected, never resolved by a case): `openItems` is 2. K also has three saved addresses, an account
 * cart of two lines and a guest Order `gOrder` whose recipient mobile is K's (never counted: the id-keyed lookup
 * excludes it). `settled` makes the jar-side `retainedEvidence` comparison non-empty. Every Order is built before the
 * request, because a closing account cannot place.
 */
type FinishingFixture = CompletionBase & {
  refundable: FixtureOrder; uncollected: FixtureOrder; settled: FixtureOrder;
  gOrder: FixtureOrder & { password: string }; openItems: 2;
};

export async function finishingFixture(context: FixtureContext): Promise<FinishingFixture> {
  const base = await completionBase(context, 'finishing');
  const refundable = await plainOrder(context.api, base.k, base.products);
  const collected = await refundableOrder(base.mod.session, refundable, base.d1);
  const reason = syntheticRefundReason();
  await accountSender(base.session)(refundable, reason, {
    paid: collected.amount, refunded: '0.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason },
  });
  const uncollected = await deliveredOrder(base.mod.session, await plainOrder(context.api, base.k, base.products), base.d1);
  const settled = await plainOrder(context.api, base.k, base.products);
  await refundableOrder(base.mod.session, settled, base.d1);
  await savedData(context, base);
  const gOrder = await guestReviewOrder(context.playwright, 'plain', base.products, syntheticRecipient({ mobile: base.k.mobile }));
  expect(closureStateById(base.userId).accountState, 'K starts ACTIVE').toBe('ACTIVE');
  return { ...base, refundable, uncollected, settled, gOrder, openItems: 2 };
}

/** The Order kinds `historyFixture` can build (all count 0: nothing is open, so closure is immediate). */
type HistoryKind = 'settled' | 'cancelled' | 'rejected' | 'failedNotice';

/**
 * Ticket 47 fixture of cases that close at once: `settled` (Delivered and collected), `cancelled` (cancelled before
 * collection), `rejected` (Delivered and collected, its refund request `REJECTED`) and `failedNotice` (Delivered and
 * collected; once the jar's capture worker has sent its SMS, `ORDER_PLACED` / `SMS` is set to a terminal failure with
 * `seedDeliveryOutcome`, the guarded SQL stand-in of Ticket 52), as `kinds` selects (default the first three). The
 * count is 0, so E1 completes the closure. `guest` adds a guest Order `gOrder` with K's mobile as recipient mobile. K
 * also has three saved addresses and a two-line account cart.
 */
type HistoryFixture = CompletionBase & {
  settled: FixtureOrder | null; cancelled: FixtureOrder | null; rejected: FixtureOrder | null;
  failedNotice: FixtureOrder | null; gOrder: (FixtureOrder & { password: string }) | null; openItems: 0;
};

export async function historyFixture(context: FixtureContext,
  options: { kinds?: HistoryKind[]; guest?: boolean } = {}): Promise<HistoryFixture> {
  const kinds = options.kinds ?? ['settled', 'cancelled', 'rejected'];
  const base = await completionBase(context, 'history');
  const built: Record<HistoryKind, FixtureOrder | null> = { settled: null, cancelled: null, rejected: null, failedNotice: null };
  if (kinds.includes('settled')) {
    built.settled = await plainOrder(context.api, base.k, base.products);
    await refundableOrder(base.mod.session, built.settled, base.d1);
  }
  if (kinds.includes('cancelled')) built.cancelled = await cancelledOrder(base.auth, await plainOrder(context.api, base.k, base.products));
  if (kinds.includes('rejected')) built.rejected = await rejectedOrder(base, context);
  if (kinds.includes('failedNotice')) {
    built.failedNotice = await plainOrder(context.api, base.k, base.products);
    await refundableOrder(base.mod.session, built.failedNotice, base.d1);
    await seedDeliveryOutcome(built.failedNotice.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
  }
  await savedData(context, base);
  const gOrder = options.guest === true
    ? await guestReviewOrder(context.playwright, 'plain', base.products, syntheticRecipient({ mobile: base.k.mobile })) : null;
  expect(closureStateById(base.userId).accountState, 'K starts ACTIVE').toBe('ACTIVE');
  return { ...base, ...built, gOrder, openItems: 0 };
}
