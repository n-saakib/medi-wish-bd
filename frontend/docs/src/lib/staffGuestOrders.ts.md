# `src/lib/staffGuestOrders.ts`

Source: [`src/lib/staffGuestOrders.ts`](../../../src/lib/staffGuestOrders.ts)

## Purpose

The Ticket 44 staff guest Order search boundary (plan D3-D4, D7, §4), through the session's `authenticatedFetch` (Bearer; a `401` stays the session's expiry). Responses are untrusted and projected strictly; nothing here logs or stores a body.

## Interface

- Types `GuestOrderItem` (`id`, `trackingNumber`, `placedAt`, `recipientName`, `mobile`, `status`, `total`), `GuestOrderPage`, `GuestOrderFilters`.
- `normalizeGuestMobile(value)` - mirrors D4: ASCII only, at most 32 characters, spaces and hyphens removed, `+` only first, `+880`/`880` before 10 digits becomes `0`; the result is 11 digits (`isMobile`) or null. The Tracking Number reuses [`normalizeTrackingNumber`](guestTracking.ts.md).
- `formatGuestMobile(mobile)` - `01711000000` as `+880 1711-000000`.
- `projectGuestOrderPage(body)` - exact page and item keys, at most `size` items, lower-case UUID, Tracking Number, instant, recipient 1-100 characters, 11-digit mobile, known status and a 2-decimal total.
- `searchGuestOrders(session, filters, page)` - `POST /api/staff/guest-orders/search` with `{mobile?, trackingNumber?, page}` (an empty filter is omitted; values never enter the URL). The answer must be for that page, hold `min(size, max(0, totalItems - page x size))` items and match the filters; otherwise `INVALID_RESPONSE`. Failures keep only code and status.

## Verification

[`tests/staffGuestOrders.test.ts`](../../tests/staffGuestOrders.test.ts.md) (U-F1); [`tests/staffGuestOrders.integration.test.ts`](../../tests/staffGuestOrders.integration.test.ts.md) against the real API.

## Ticket 41

`projectGuestOrderPage` accepts `FAILED_DELIVERY`, `DELIVERED` and `RETURNED` through `isOrderStatus`; no code change. Verified in [`tests/staffGuestOrders.test.ts`](../../tests/staffGuestOrders.test.ts.md).
