# `src/lib/checkout.ts`

Source: [`src/lib/checkout.ts`](../../../src/lib/checkout.ts)

## Purpose

The Ticket 25 checkout API boundary (plan §4): the Delivery Fee read, the guest binding, guest and account placement, and the strict projection of a placement answer; and the Ticket 27 payment start (plan §4.3–4.4, §7.3). Requests go through the shared [`api.ts`](api.ts.md) boundary (10-second timeout, bounded errors). Nothing here logs or stores a body.

## Interface

- `trackingNumberPattern` (`MW-XXXX-XXXX`, Crockford alphabet) and `guestPasswordPattern` (`XXXX-XXXX-XXXX`).
- `PaymentMethod` (`COD` | `ONLINE`) and `isPaymentMethod(value)` (exact upper case), shared with [`orders.ts`](orders.ts.md) and [`staffOrders.ts`](staffOrders.ts.md).
- `OrderStatus` (`PLACED` | `CONFIRMED`) and `isOrderStatus(value)`, defined here so `orders.ts` imports from this module and not the reverse (no import cycle); `orders.ts` re-exports them for the staff boundary.
- Types: `CheckoutAddress`, `PlacementBody` (`placementId`, `paymentMethod`, `lines[{productId, quantity}]`, `expectedTotal`, and either `address` or `savedAddressId`), `OrderSummary`, `PlacedOrder` (`status` is an `OrderStatus`: a replay prints the stored status, which may be `CONFIRMED`), `PlacementResult` = `placed{order, guestPassword}` | `replayed{order}` | `conflict{trackingNumber}`.
- `loadDeliveryFee(signal?, options)` — `GET /api/checkout/delivery-fee` with `credentials: 'omit'`; returns the 2-decimal fee string.
- `openGuestCheckout(csrfToken, options)` — `POST /api/checkout/guest-binding` with `X-XSRF-TOKEN` and `credentials: 'include'`; expects `204`.
- `placeGuestOrder(csrfToken, body, options)` — `POST /api/checkout/guest-orders` with CSRF and the binding cookie.
- `placeAccountOrder(session, body)` — `POST /api/user/me/orders` through the session's `authenticatedFetch` (Bearer, no CSRF, no cookie). A `401` stays the session's expiry; it never falls back to the guest route.
- `projectPlacedOrder(value, {guest, status})` — accepts `201` (`replayed: false`) or `200` (`replayed: true`) only. `guestPassword` must be present, and match the pattern, exactly on a guest `201`; a password anywhere else, a bad Tracking Number, an unknown status (`isOrderStatus`), a status other than `PLACED` on a `201`, an unknown method, an unparsable `placedAt` or bad money rejects the whole answer.
- A `409 PLACEMENT_CONFLICT` is read before the bounded error: a valid `trackingNumber` gives `conflict`; a missing or malformed one is `INVALID_RESPONSE` (an unknown outcome). Other failures keep only their code and status.
- Ticket 27 types: `PaymentStartBody` (`trackingNumber`, `attemptKey`, `expectedAmount`), `PaymentAttempt` = `OPEN{amount, currency: BDT, gatewayUrl}` | `VERIFYING{amount, currency: BDT}`, `PaymentStart` (`attempt`, `replayed`).
- `projectPaymentAttempt(value, status)` — `201` (`replayed: false`) or `200` (`replayed: true`) only; exact keys at both levels; 2-decimal amount; `BDT`; `OPEN` requires an absolute `http(s)` `gatewayUrl` of at most 1024 characters, `VERIFYING` has none. The server checks the URL's origin against its gateway allow-list.
- `startGuestPayment(csrfToken, body, options)` — `POST /api/checkout/guest-orders/payment-attempts` with CSRF and the binding cookie; `startAccountPayment(session, body)` — `POST /api/user/me/orders/payment-attempts` through `authenticatedFetch`. Both use `paymentStartTimeoutMs` (30 s, above the server's 5 s connect + 20 s provider bounds, V7); refusals keep only code and status; a malformed success is `INVALID_RESPONSE`.
- `openGatewayPage(url)` — `window.location.assign`; a separate function so unit tests can observe the navigation.
- `isMoney(value)` and `projectSummary(value)` — the 2-decimal money check and the `{items, saving, deliveryFee, total}` projection, exported unchanged for the Ticket 33 [Order history projection](orders.ts.md).
- `checkoutTotal(items, fee)` — exact paisa sum with `BigInt`; refuses anything that is not a non-negative 2-decimal string.
- `isUnknownOutcome(reason)` — true for a non-`ApiError`, status `0`, `5xx` or `INVALID_RESPONSE`: the Order may exist, so only **Try again** with the same id and body may follow.

## Verification

[`tests/checkout.test.ts`](../../tests/checkout.test.ts.md) (U-F1–U-F3; Ticket 27 U-F1); the real client against the jar in [`onlineCheckout.integration.test.ts`](../../tests/onlineCheckout.integration.test.ts.md).
