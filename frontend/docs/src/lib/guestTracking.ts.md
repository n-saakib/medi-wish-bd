# `src/lib/guestTracking.ts`

Source: [`src/lib/guestTracking.ts`](../../../src/lib/guestTracking.ts)

## Purpose

The Ticket 30 guest Order tracking API boundary (plan §4, §7.5): one lookup with the Tracking Number and password, then reads and the end of access through the HttpOnly `MW_GUEST_ORDER` cookie only. Every call uses `apiRequest` with `credentials: 'include'` and no `Authorization` header; nothing is logged, stored in the browser or put in a URL. Each function takes `ApiClientOptions` last, as the checkout clients do, so Node tests can pass the API URL and a cookie-carrying fetch.

## Interface

- `lookupGuestOrder(csrfToken, { trackingNumber, password }, options?)` — `POST /api/guest-orders/lookup` with a JSON body of exactly those two keys and `X-XSRF-TOKEN`. `204` is `'opened'`; `401` `'mismatch'`, `429` `'limited'` and `400` `'invalid'` (each refusal body is read to its end through `boundedError` and dropped); any other status, a network failure or a timeout throws a bounded `ApiError`.
- `loadTrackedOrder(options?)` — `GET /api/guest-orders/current`. `200` is `{ kind: 'found', order }` through `projectTrackedOrder` of [`orders.ts`](orders.ts.md) (64 KiB bound; an invalid, id-carrying or oversized body is `INVALID_RESPONSE`); `401` is `{ kind: 'noAccess' }` (missing, expired or revoked access, which the page cannot and need not tell apart); other failures throw.
- `endTrackedOrder(csrfToken, options?)` — `DELETE /api/guest-orders/current`; only a `204` (which clears the cookie) resolves.
- `normalizeTrackingNumber(value)` — plan D7: refuses non-ASCII, trims, upper-cases and matches `trackingNumberPattern`; returns the normalized value or `null`.
- `isGuestPasswordInput(value)` — plan D7: ASCII, trimmed, hyphens removed and upper-cased, exactly 12 Crockford Base32 symbols.

The form sends the values as typed; the API applies the same normalization, so the client check only saves a request.

## Ticket 35

`requestTrackedRefund(csrfToken, reason, options)` posts `{reason}` to `/api/guest-orders/current/refund-request` with credentials, the `X-XSRF-TOKEN` header and no Authorization. A `401` is `{kind: 'noAccess'}` (the cookie is gone), a `200` is the tracked Order read through `projectTrackedOrder` with the 64 KiB bound, and any other status is the bounded error. It is never retried here.

## Verification

`tests/guestTracking.test.ts` (U-F2) and the Node integration test [`tests/guestTracking.integration.test.ts`](../../tests/guestTracking.integration.test.ts.md).

## Ticket 38

`cancelTrackedOrder(csrfToken, options)` is `POST /api/guest-orders/current/cancel` with the body `{}`, the `X-XSRF-TOKEN` header and the guest cookie (`credentials: 'include'`, no Authorization): `401` is `{ kind: 'noAccess' }`, a `200` is the tracked Order (with `cancellation`, no `version`) read through the same projection as `loadTrackedOrder`, other refusals keep only code and status. Verified in [`tests/guestTracking.test.ts`](../../tests/guestTracking.test.ts.md).
