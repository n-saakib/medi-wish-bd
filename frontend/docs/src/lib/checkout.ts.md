# `src/lib/checkout.ts`

Source: [`src/lib/checkout.ts`](../../../src/lib/checkout.ts)

## Purpose

The Ticket 25 checkout API boundary (plan §4): the Delivery Fee read, the guest binding, guest and account placement, and the strict projection of a placement answer. Requests go through the shared [`api.ts`](api.ts.md) boundary (10-second timeout, bounded errors). Nothing here logs or stores a body.

## Interface

- `trackingNumberPattern` (`MW-XXXX-XXXX`, Crockford alphabet) and `guestPasswordPattern` (`XXXX-XXXX-XXXX`).
- Types: `CheckoutAddress`, `PlacementBody` (`placementId`, `paymentMethod: 'COD'`, `lines[{productId, quantity}]`, `expectedTotal`, and either `address` or `savedAddressId`), `OrderSummary`, `PlacedOrder`, `PlacementResult` = `placed{order, guestPassword}` | `replayed{order}` | `conflict{trackingNumber}`.
- `loadDeliveryFee(signal?, options)` — `GET /api/checkout/delivery-fee` with `credentials: 'omit'`; returns the 2-decimal fee string.
- `openGuestCheckout(csrfToken, options)` — `POST /api/checkout/guest-binding` with `X-XSRF-TOKEN` and `credentials: 'include'`; expects `204`.
- `placeGuestOrder(csrfToken, body, options)` — `POST /api/checkout/guest-orders` with CSRF and the binding cookie.
- `placeAccountOrder(session, body)` — `POST /api/user/me/orders` through the session's `authenticatedFetch` (Bearer, no CSRF, no cookie). A `401` stays the session's expiry; it never falls back to the guest route.
- `projectPlacedOrder(value, {guest, status})` — accepts `201` (`replayed: false`) or `200` (`replayed: true`) only. `guestPassword` must be present, and match the pattern, exactly on a guest `201`; a password anywhere else, a bad Tracking Number, a status other than `PLACED`, a method other than `COD`, an unparsable `placedAt` or bad money rejects the whole answer.
- A `409 PLACEMENT_CONFLICT` is read before the bounded error: a valid `trackingNumber` gives `conflict`; a missing or malformed one is `INVALID_RESPONSE` (an unknown outcome). Other failures keep only their code and status.
- `isMoney(value)` and `projectSummary(value)` — the 2-decimal money check and the `{items, saving, deliveryFee, total}` projection, exported unchanged for the Ticket 33 [Order history projection](orders.ts.md).
- `checkoutTotal(items, fee)` — exact paisa sum with `BigInt`; refuses anything that is not a non-negative 2-decimal string.
- `isUnknownOutcome(reason)` — true for a non-`ApiError`, status `0`, `5xx` or `INVALID_RESPONSE`: the Order may exist, so only **Try again** with the same id and body may follow.

## Verification

[`tests/checkout.test.ts`](../../tests/checkout.test.ts.md) (U-F1–U-F3).
