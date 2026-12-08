import {
  ApiError, apiRequest, boundedError, boundedText, endpoint, invalidResponse, isRecord, readJsonResponse,
  type ApiClientOptions,
} from './api';
import type { QuoteRequestLine } from './cartQuote';
import type { SessionClient } from './session';

export const trackingNumberPattern = /^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const guestPasswordPattern = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;
const moneyPattern = /^[0-9]{1,11}\.[0-9]{2}$/;
const maxErrorCodeLength = 64;
const maxTimestampLength = 40;

export type CheckoutAddress = { recipientName: string; mobile: string; addressLine: string; city: string };
/** The placement body (plan §4.2): exactly these keys, with either a typed address or, for an account, a saved one. */
export type PlacementBody = {
  placementId: string;
  paymentMethod: 'COD';
  lines: QuoteRequestLine[];
  expectedTotal: string;
} & ({ address: CheckoutAddress } | { savedAddressId: string });
export type OrderSummary = { items: string; saving: string; deliveryFee: string; total: string };
export type PlacedOrder = { trackingNumber: string; status: 'PLACED'; paymentMethod: 'COD'; placedAt: string; summary: OrderSummary };
/** A new Order (`guestPassword` only for a guest), a replay of the stored one, or a conflict naming the existing one. */
export type PlacementResult =
  | { kind: 'placed'; order: PlacedOrder; guestPassword: string | null }
  | { kind: 'replayed'; order: PlacedOrder }
  | { kind: 'conflict'; trackingNumber: string };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

export const isMoney = (value: unknown): value is string => typeof value === 'string' && moneyPattern.test(value);

export function projectSummary(value: unknown): OrderSummary | undefined {
  if (!isRecord(value) || !isMoney(value.items) || !isMoney(value.saving) || !isMoney(value.deliveryFee) || !isMoney(value.total)) {
    return undefined;
  }
  return { items: value.items, saving: value.saving, deliveryFee: value.deliveryFee, total: value.total };
}

/**
 * The placement answer of `status` (201 new, 200 replay). `guestPassword` must be present on a guest `201` and absent
 * everywhere else; its presence elsewhere, a bad Tracking Number or bad money makes the whole answer invalid.
 */
export function projectPlacedOrder(value: unknown, { guest, status }: { guest: boolean; status: number })
  : { order: PlacedOrder; guestPassword: string | null } | undefined {
  if (!isRecord(value) || Array.isArray(value) || (status !== 200 && status !== 201) || value.replayed !== (status === 200)) {
    return undefined;
  }
  const withPassword = guest && status === 201;
  if (withPassword !== Object.hasOwn(value, 'guestPassword')) return undefined;
  if (withPassword && (typeof value.guestPassword !== 'string' || !guestPasswordPattern.test(value.guestPassword))) return undefined;
  const order = value.order;
  if (!isRecord(order) || typeof order.trackingNumber !== 'string' || !trackingNumberPattern.test(order.trackingNumber)
    || order.status !== 'PLACED' || order.paymentMethod !== 'COD' || !boundedText(order.placedAt, maxTimestampLength)
    || Number.isNaN(Date.parse(order.placedAt))) {
    return undefined;
  }
  const summary = projectSummary(order.summary);
  if (!summary) return undefined;
  return {
    order: { trackingNumber: order.trackingNumber, status: 'PLACED', paymentMethod: 'COD', placedAt: order.placedAt, summary },
    guestPassword: withPassword ? value.guestPassword as string : null,
  };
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
    ? { kind: 'placed', order: placed.order, guestPassword: placed.guestPassword }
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
