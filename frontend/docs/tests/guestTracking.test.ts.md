# `tests/guestTracking.test.ts`

Source: [`tests/guestTracking.test.ts`](../../tests/guestTracking.test.ts)

## Purpose

Ticket 30 U-F2: unit coverage of the [guest tracking client](../src/lib/guestTracking.ts.md) with `apiRoutes` and synthetic Tracking Numbers and passwords; no server is needed.

- Requests: the lookup is a `POST` with JSON, `X-XSRF-TOKEN`, `credentials: 'include'`, no `Authorization` and no query string, and its body is exactly the pair; `401`, `429` and `400` map to `mismatch`, `limited` and `invalid` with the refusal body read to its end; a `403`, a `5xx` and a network failure throw a bounded `ApiError`.
- Reading: `GET current` sends credentials without `Authorization`; a `401` is `noAccess`; an invalid, `id`-carrying or oversized body is refused.
- Ending: `DELETE current` sends the CSRF header; only a `204` counts.
- No call writes to `localStorage`, `sessionStorage` or `indexedDB`.
- Input shape (plan D7): `normalizeTrackingNumber` trims, upper-cases and accepts only Crockford groups; `isGuestPasswordInput` accepts 12 symbols with or without hyphens in any case and refuses wrong lengths, excluded letters, spaces and non-ASCII.

Run with `npx vitest run --project unit tests/guestTracking.test.ts`.

## Ticket 38

Adds the guest cancel units (U-F3): `POST /api/guest-orders/current/cancel` with `{}`, the CSRF header and credentials, 401 as noAccess, 409 and server failures kept, invalid bodies refused, and the tracked read refusing a `version` or a missing `cancellation`.

## Ticket 35

`requestTrackedRefund`: the exact `{"reason"}` body with credentials, the CSRF header and no Authorization; a valid answer over 16 KiB accepted (the 64 KiB bound; its 50 padded lines carry `originalQuantity` after the merge with Ticket 39); a `401` as `noAccess`; and the bounded errors for a `409`, `400`, `403`, a network failure and an unreadable, payment-less, inconsistent or oversized (valid but padded past 64 KiB) answer, none retried.

## Ticket 36

The tracked payment fixture carries `refunded` and `refundedOn` (A4).

## Ticket 43

U-F4: the tracked Order reads `REQUESTED` on an Out for delivery Order and refuses it on a Placed one.
