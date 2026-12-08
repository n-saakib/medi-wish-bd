import {
  ApiError, apiRequest, boundedError, boundedText, endpoint, invalidResponse, isRecord, readJsonResponse,
  type ApiClientOptions,
} from './api';
import type { QuoteRequestLine } from './cartQuote';
import { createSessionClient, csrfToken as sessionCsrfToken, type SessionClient } from './session';

export const trackingNumberPattern = /^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const guestPasswordPattern = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;
const moneyPattern = /^[0-9]{1,11}\.[0-9]{2}$/;
const maxErrorCodeLength = 64;
const maxTimestampLength = 40;
const maxGatewayUrlLength = 1024;
/** Opening a payment waits up to 25 s on the gateway (connect + provider timeouts), so it gets more than the 10 s default. */
export const paymentStartTimeoutMs = 30_000;

/** How an Order is paid: Cash on Delivery, or online through the payment gateway (Ticket 27). */
export type PaymentMethod = 'COD' | 'ONLINE';
export const isPaymentMethod = (value: unknown): value is PaymentMethod => value === 'COD' || value === 'ONLINE';
/** An Order's fulfillment status as the API prints it (Ticket 34 adds `CONFIRMED`); shared with `orders.ts`. */
export type OrderStatus = 'PLACED' | 'CONFIRMED';
export const isOrderStatus = (value: unknown): value is OrderStatus => value === 'PLACED' || value === 'CONFIRMED';

export type CheckoutAddress = { recipientName: string; mobile: string; addressLine: string; city: string };
/**
 * The placement body (plan §4.2): exactly these keys, with either a typed address or, for an account, a saved one.
 * Ticket 32: a guest body may add the optional checkout `email` (omitted when blank; never on the account route).
 */
export type PlacementBody = {
  placementId: string;
  paymentMethod: PaymentMethod;
  lines: QuoteRequestLine[];
  expectedTotal: string;
  email?: string;
} & ({ address: CheckoutAddress } | { savedAddressId: string });
export type OrderSummary = { items: string; saving: string; deliveryFee: string; total: string };
/** The placed Order; a replay carries the stored status, which may already be `CONFIRMED`. */
export type PlacedOrder = { trackingNumber: string; status: OrderStatus; paymentMethod: PaymentMethod; placedAt: string; summary: OrderSummary };
/**
 * A new Order (`guestPassword` only for a guest; `passwordEmail` true only when a guest may email it, Ticket 32), a replay
 * of the stored one, or a conflict naming the existing one.
 */
export type PlacementResult =
  | { kind: 'placed'; order: PlacedOrder; guestPassword: string | null; passwordEmail: boolean }
  | { kind: 'replayed'; order: PlacedOrder }
  | { kind: 'conflict'; trackingNumber: string };
/** The initiation body (Ticket 27 plan §4.3): exactly these keys. */
export type PaymentStartBody = { trackingNumber: string; attemptKey: string; expectedAmount: string };
/**
 * A Payment Attempt as the initiation answers it: `OPEN` with the gateway page to go to, or `VERIFYING` (the outcome
 * of opening it is not known yet, so the customer must not pay again).
 */
export type PaymentAttempt =
  | { state: 'OPEN'; amount: string; currency: 'BDT'; gatewayUrl: string }
  | { state: 'VERIFYING'; amount: string; currency: 'BDT' };
export type PaymentStart = { attempt: PaymentAttempt; replayed: boolean };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

export const isMoney = (value: unknown): value is string => typeof value === 'string' && moneyPattern.test(value);

export function projectSummary(value: unknown): OrderSummary | undefined {
  if (!isRecord(value) || !isMoney(value.items) || !isMoney(value.saving) || !isMoney(value.deliveryFee) || !isMoney(value.total)) {
    return undefined;
  }
  return { items: value.items, saving: value.saving, deliveryFee: value.deliveryFee, total: value.total };
}

/**
 * The placement answer of `status` (201 new, 200 replay). `guestPassword` and the boolean `passwordEmail` (Ticket 32)
 * must be present on a guest `201` and absent everywhere else; their presence elsewhere, a bad Tracking Number or bad
 * money makes the whole answer invalid.
 */
export function projectPlacedOrder(value: unknown, { guest, status }: { guest: boolean; status: number })
  : { order: PlacedOrder; guestPassword: string | null; passwordEmail: boolean } | undefined {
  if (!isRecord(value) || Array.isArray(value) || (status !== 200 && status !== 201) || value.replayed !== (status === 200)) {
    return undefined;
  }
  const withPassword = guest && status === 201;
  if (withPassword !== Object.hasOwn(value, 'guestPassword')) return undefined;
  if (withPassword && (typeof value.guestPassword !== 'string' || !guestPasswordPattern.test(value.guestPassword))) return undefined;
  if (withPassword !== Object.hasOwn(value, 'passwordEmail')) return undefined;
  if (withPassword && typeof value.passwordEmail !== 'boolean') return undefined;
  const order = value.order;
  if (!isRecord(order) || typeof order.trackingNumber !== 'string' || !trackingNumberPattern.test(order.trackingNumber)
    || !isOrderStatus(order.status) || !isPaymentMethod(order.paymentMethod) || !boundedText(order.placedAt, maxTimestampLength)
    || Number.isNaN(Date.parse(order.placedAt))) {
    return undefined;
  }
  // A new Order is always PLACED; only a replay may answer a later status (a D4 replay after a confirm is CONFIRMED).
  if (status === 201 && order.status !== 'PLACED') return undefined;
  const summary = projectSummary(order.summary);
  if (!summary) return undefined;
  return {
    order: {
      trackingNumber: order.trackingNumber, status: order.status, paymentMethod: order.paymentMethod, placedAt: order.placedAt, summary,
    },
    guestPassword: withPassword ? value.guestPassword as string : null,
    passwordEmail: withPassword && value.passwordEmail === true,
  };
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}

function isGatewayUrl(value: unknown): value is string {
  if (!boundedText(value, maxGatewayUrlLength)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * The initiation answer of `status` (201 new, 200 replay): exact keys, `replayed` matching the status, a two-decimal
 * amount in `BDT`, and a `gatewayUrl` (absolute `http(s)`, at most 1024 characters) on `OPEN` only; otherwise undefined.
 * The server checks the URL's origin against its allowed gateway origins.
 */
export function projectPaymentAttempt(value: unknown, status: number): PaymentStart | undefined {
  if (!isRecord(value) || Array.isArray(value) || (status !== 200 && status !== 201) || !hasExactKeys(value, ['attempt', 'replayed'])
    || value.replayed !== (status === 200)) return undefined;
  const attempt = value.attempt;
  if (!isRecord(attempt) || Array.isArray(attempt) || !isMoney(attempt.amount) || attempt.currency !== 'BDT') return undefined;
  if (attempt.state === 'OPEN' && hasExactKeys(attempt, ['state', 'amount', 'currency', 'gatewayUrl'])
    && isGatewayUrl(attempt.gatewayUrl)) {
    return { attempt: { state: 'OPEN', amount: attempt.amount, currency: 'BDT', gatewayUrl: attempt.gatewayUrl }, replayed: value.replayed };
  }
  if (attempt.state === 'VERIFYING' && hasExactKeys(attempt, ['state', 'amount', 'currency'])) {
    return { attempt: { state: 'VERIFYING', amount: attempt.amount, currency: 'BDT' }, replayed: value.replayed };
  }
  return undefined;
}

async function readPaymentStart(response: Response): Promise<PaymentStart> {
  if (response.status !== 200 && response.status !== 201) throw await boundedError(response);
  const started = projectPaymentAttempt(await readJsonResponse(response), response.status);
  if (!started) throw invalidResponse(response.status);
  return started;
}

/**
 * Reads a placement answer. A `409 PLACEMENT_CONFLICT` is read here (the bounded error keeps only the code): its
 * Tracking Number makes a `conflict`, and a missing or malformed one is an invalid response. Other failures keep only
 * their code and status.
 */
async function readPlacement(response: Response, guest: boolean): Promise<PlacementResult> {
  if (response.status === 409) {
    let body: unknown = null;
    try {
      body = await readJsonResponse(response);
    } catch (reason) {
      if (!(reason instanceof ApiError) || reason.code !== 'INVALID_RESPONSE') throw reason;
    }
    if (isRecord(body) && body.code === 'PLACEMENT_CONFLICT') {
      if (typeof body.trackingNumber !== 'string' || !trackingNumberPattern.test(body.trackingNumber)) throw invalidResponse(409);
      return { kind: 'conflict', trackingNumber: body.trackingNumber };
    }
    throw new ApiError(isRecord(body) && boundedText(body.code, maxErrorCodeLength) ? body.code : 'REQUEST_FAILED', 409);
  }
  if (response.status !== 200 && response.status !== 201) throw await boundedError(response);
  const placed = projectPlacedOrder(await readJsonResponse(response), { guest, status: response.status });
  if (!placed) throw invalidResponse(response.status);
  return response.status === 201
    ? { kind: 'placed', order: placed.order, guestPassword: placed.guestPassword, passwordEmail: placed.passwordEmail }
    : { kind: 'replayed', order: placed.order };
}

/** `GET /api/checkout/delivery-fee`: the current Delivery Fee as a 2-decimal string. Anonymous, never cached. */
export function loadDeliveryFee(signal?: AbortSignal, options: ApiClientOptions = {}): Promise<string> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/checkout/delivery-fee', options.baseUrl),
    { method: 'GET', credentials: 'omit', signal }, async (response) => {
      if (response.status !== 200) throw await boundedError(response);
      const body = await readJsonResponse(response);
      if (!isRecord(body) || !isMoney(body.deliveryFee)) throw invalidResponse(response.status);
      return body.deliveryFee;
    });
}

/**
 * The CSRF token of a guest command (placement, binding, password email): read through `options` when the page was
 * given injected API options, else through the app's session client.
 */
export function guestCsrfToken(options?: ApiClientOptions): Promise<string> {
  return options ? createSessionClient(options).csrfToken() : sessionCsrfToken();
}

/**
 * `GET /api/checkout/options` (Ticket 32): whether guest checkout offers the optional email for the password. Anonymous,
 * never cached; anything but a boolean `passwordEmail` is an invalid response.
 */
export function loadGuestCheckoutOptions(signal?: AbortSignal, options: ApiClientOptions = {}): Promise<{ passwordEmail: boolean }> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/checkout/options', options.baseUrl),
    { method: 'GET', credentials: 'omit', signal }, async (response) => {
      if (response.status !== 200) throw await boundedError(response);
      const body = await readJsonResponse(response);
      if (!isRecord(body) || Array.isArray(body) || typeof body.passwordEmail !== 'boolean') throw invalidResponse(response.status);
      return { passwordEmail: body.passwordEmail };
    });
}

export const passwordEmailOutcomes = ['SENT', 'FAILED', 'UNKNOWN'] as const;
export type PasswordEmailOutcome = typeof passwordEmailOutcomes[number];
/** The send command (Ticket 32 plan D6): exactly these keys; the address comes only from the Order. */
export type PasswordEmailCommand = { commandId: string; trackingNumber: string; password: string };
export type PasswordEmailResult = { commandId: string; outcome: PasswordEmailOutcome; replayed: boolean };

/**
 * The `200` send answer (plan D10): exactly `commandId`, `outcome` and `replayed`, the `commandId` the one sent (any
 * case) and a known outcome; anything else is undefined.
 */
export function projectPasswordEmailResult(value: unknown, commandId: string): PasswordEmailResult | undefined {
  if (!isRecord(value) || Array.isArray(value)) return undefined;
  if (Object.keys(value).sort().join(',') !== 'commandId,outcome,replayed') return undefined;
  if (typeof value.commandId !== 'string' || value.commandId.toLowerCase() !== commandId.toLowerCase()) return undefined;
  const outcome = passwordEmailOutcomes.find((known) => known === value.outcome);
  if (!outcome || typeof value.replayed !== 'boolean') return undefined;
  return { commandId: value.commandId, outcome, replayed: value.replayed };
}

/**
 * `POST /api/checkout/guest-orders/password-email` with the binding cookie and the CSRF token (Ticket 32): asks the API
 * to email the Order's Tracking Number and password once to its checkout email. The password travels only in this body.
 */
export function sendGuestPasswordEmail(csrfToken: string, body: PasswordEmailCommand, options: ApiClientOptions = {})
  : Promise<PasswordEmailResult> {
  const { commandId, trackingNumber, password } = body;
  return apiRequest(options.fetch ?? fetch, endpoint('/api/checkout/guest-orders/password-email', options.baseUrl), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken },
    body: JSON.stringify({ commandId, trackingNumber, password }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const result = projectPasswordEmailResult(await readJsonResponse(response), commandId);
    if (!result) throw invalidResponse(response.status);
    return result;
  });
}

/** `POST /api/checkout/guest-binding`: asks for the HttpOnly guest binding cookie; answers `204`. */
export function openGuestCheckout(csrfToken: string, options: ApiClientOptions = {}): Promise<void> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/checkout/guest-binding', options.baseUrl), {
    method: 'POST', credentials: 'include', headers: { 'X-XSRF-TOKEN': csrfToken },
  }, async (response) => {
    if (response.status !== 204) throw await boundedError(response);
  });
}

/** `POST /api/checkout/guest-orders` with the binding cookie and the CSRF token. */
export function placeGuestOrder(csrfToken: string, body: PlacementBody, options: ApiClientOptions = {}): Promise<PlacementResult> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/checkout/guest-orders', options.baseUrl), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken },
    body: JSON.stringify(body),
  }, (response) => readPlacement(response, true));
}

/** `POST /api/user/me/orders` through the session's Bearer request; a `401` is the session's expiry, never a guest retry. */
export function placeAccountOrder(session: Session, body: PlacementBody): Promise<PlacementResult> {
  return session.authenticatedFetch('/api/user/me/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, (response) => readPlacement(response, false));
}

/** `POST /api/checkout/guest-orders/payment-attempts` with the binding cookie and the CSRF token (Ticket 27). */
export function startGuestPayment(csrfToken: string, body: PaymentStartBody, options: ApiClientOptions = {}): Promise<PaymentStart> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/checkout/guest-orders/payment-attempts', options.baseUrl), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken },
    body: JSON.stringify(body),
  }, readPaymentStart, { timeoutMs: paymentStartTimeoutMs });
}

/** `POST /api/user/me/orders/payment-attempts` through the session's Bearer request (Ticket 27). */
export function startAccountPayment(session: Session, body: PaymentStartBody): Promise<PaymentStart> {
  return session.authenticatedFetch('/api/user/me/orders/payment-attempts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, readPaymentStart, { timeoutMs: paymentStartTimeoutMs });
}

/** Sends this tab to the gateway page of an `OPEN` attempt; its own function so that unit tests can observe it. */
export function openGatewayPage(gatewayUrl: string): void {
  window.location.assign(gatewayUrl);
}

/** `items + fee`, exact in paisa (no floating point). */
export function checkoutTotal(items: string, fee: string): string {
  if (!/^\d+\.\d{2}$/.test(items) || !/^\d+\.\d{2}$/.test(fee)) throw new Error('A 2-decimal money string is required');
  const sum = (BigInt(items.replace('.', '')) + BigInt(fee.replace('.', ''))).toString().padStart(3, '0');
  return `${sum.slice(0, -2)}.${sum.slice(-2)}`;
}

/**
 * Whether a failed placement leaves its outcome unknown (no answer, a timeout, a `5xx` or an unreadable answer): the
 * Order may exist, so only **Try again** with the same id and body may follow.
 */
export function isUnknownOutcome(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.status >= 500 || reason.code === 'INVALID_RESPONSE';
}
