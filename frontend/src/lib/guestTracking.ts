import { apiRequest, boundedError, endpoint, invalidResponse, readJsonResponse, type ApiClientOptions } from './api';
import { trackingNumberPattern } from './checkout';
import { maxDetailBytes, projectTrackedOrder, type TrackedOrder } from './orders';

/** What one lookup did: opened access (`204`), or the bounded refusal the form shows. */
export type LookupOutcome = 'opened' | 'mismatch' | 'limited' | 'invalid';
/** A tracked-Order read: the Order, or `noAccess` when the access cookie is missing, expired or revoked (`401`). */
export type TrackedOrderResult = { kind: 'found'; order: TrackedOrder } | { kind: 'noAccess' };
export type GuestCredentials = { trackingNumber: string; password: string };

const passwordSymbolsPattern = /^[0-9A-HJKMNP-TV-Z]{12}$/;
const isAscii = (value: string) => [...value].every((character) => character.charCodeAt(0) <= 0x7f);

/** The Tracking Number as the API matches it (plan D7: ASCII, trimmed, upper case), or null for a bad shape. */
export function normalizeTrackingNumber(value: string): string | null {
  if (!isAscii(value)) return null;
  const normalized = value.trim().toUpperCase();
  return trackingNumberPattern.test(normalized) ? normalized : null;
}

/** Whether `value` is a guest password the API accepts (plan D7): 12 Crockford symbols, hyphens and case ignored. */
export function isGuestPasswordInput(value: string): boolean {
  return isAscii(value) && passwordSymbolsPattern.test(value.trim().replaceAll('-', '').toUpperCase());
}

/**
 * `POST /api/guest-orders/lookup`: checks the pair once; a `204` sets the HttpOnly access cookie. Refusal bodies are
 * read to their end (bounded) and dropped; any other answer throws a bounded `ApiError`.
 */
export function lookupGuestOrder(csrfToken: string, body: GuestCredentials, options: ApiClientOptions = {})
  : Promise<LookupOutcome> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/guest-orders/lookup', options.baseUrl), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken },
    body: JSON.stringify({ trackingNumber: body.trackingNumber, password: body.password }),
  }, async (response) => {
    if (response.status === 204) return 'opened';
    const error = await boundedError(response);
    if (response.status === 401) return 'mismatch';
    if (response.status === 429) return 'limited';
    if (response.status === 400) return 'invalid';
    throw error;
  });
}

/** `GET /api/guest-orders/current` with the access cookie only. */
export function loadTrackedOrder(options: ApiClientOptions = {}): Promise<TrackedOrderResult> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/guest-orders/current', options.baseUrl),
    { method: 'GET', credentials: 'include' }, async (response) => {
      if (response.status === 401) {
        await boundedError(response);
        return { kind: 'noAccess' };
      }
      if (response.status !== 200) throw await boundedError(response);
      const order = projectTrackedOrder(await readJsonResponse(response, maxDetailBytes));
      if (!order) throw invalidResponse(response.status);
      return { kind: 'found', order };
    });
}

/**
 * `POST /api/guest-orders/current/cancel` with exactly `{}` (Ticket 38 D5) and the access cookie: the cancelled Order,
 * or `noAccess` for a `401`. A refused cancel is `409 STALE_UPDATE`, thrown with the bounded error. Never retried here.
 */
export function cancelTrackedOrder(csrfToken: string, options: ApiClientOptions = {}): Promise<TrackedOrderResult> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/guest-orders/current/cancel', options.baseUrl), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken }, body: '{}',
  }, async (response) => {
    if (response.status === 401) {
      await boundedError(response);
      return { kind: 'noAccess' };
    }
    if (response.status !== 200) throw await boundedError(response);
    const order = projectTrackedOrder(await readJsonResponse(response, maxDetailBytes));
    if (!order) throw invalidResponse(response.status);
    return { kind: 'found', order };
  });
}

/** `DELETE /api/guest-orders/current`: ends this browser's access; only a `204` counts. */
export function endTrackedOrder(csrfToken: string, options: ApiClientOptions = {}): Promise<void> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/guest-orders/current', options.baseUrl), {
    method: 'DELETE', credentials: 'include', headers: { 'X-XSRF-TOKEN': csrfToken },
  }, async (response) => {
    if (response.status !== 204) throw await boundedError(response);
  });
}

/**
 * `POST /api/guest-orders/current/refund-request` with exactly `{"reason"}` (Ticket 35 A1, A2): the tracked Order with
 * the request, `noAccess` when the access cookie is gone (`401`), or the bounded error. `reason` is the caller's stripped
 * text. Idempotent on the server; never retried here. The answer is read with the 64 KiB detail bound.
 */
export function requestTrackedRefund(csrfToken: string, reason: string, options: ApiClientOptions = {})
  : Promise<TrackedOrderResult> {
  return apiRequest(options.fetch ?? fetch, endpoint('/api/guest-orders/current/refund-request', options.baseUrl), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken },
    body: JSON.stringify({ reason }),
  }, async (response) => {
    if (response.status === 401) {
      await boundedError(response);
      return { kind: 'noAccess' };
    }
    if (response.status !== 200) throw await boundedError(response);
    const order = projectTrackedOrder(await readJsonResponse(response, maxDetailBytes));
    if (!order) throw invalidResponse(response.status);
    return { kind: 'found', order };
  });
}
