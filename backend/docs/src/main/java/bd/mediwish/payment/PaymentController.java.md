# `PaymentController.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentController.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentController.java)

Ticket 27. The two initiation routes (impl 4.1–4.5), `consumes = application/json` (other media `415`):

- `POST /api/checkout/guest-orders/payment-attempts`: `GuestCheckoutCookie.requireScope` runs before the body is read (missing binding `403`), then the bytes are parsed (`400` when empty or malformed).
- `POST /api/user/me/orders/payment-attempts`: the Bearer principal's `userId` is the only owner input.

The body names the Order only by Tracking Number inside the caller's scope. The answer is `{"attempt":{"state","amount","currency":"BDT","gatewayUrl"?},"replayed"}`: `201` for a new attempt, `200` for a replay; `gatewayUrl` only for `OPEN`. No merchant reference, session key, attempt or Order id is ever answered. `no-store` and `X-Request-ID` come from `RequestCorrelationFilter`.
