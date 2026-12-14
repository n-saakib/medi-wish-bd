# `GuestOrderController.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderController.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderController.java)

Ticket 30 routes, all `no-store`:

- `POST /api/guest-orders/lookup` (`application/json`, CSRF, 16 KiB body limit): parses the body with `GuestOrderRequests`, passes `request.getRemoteAddr()` as the client to the limiter, answers `204` with the `MW_GUEST_ORDER` access cookie. Failures: `400 INVALID_REQUEST`, `401 AUTHENTICATION_FAILED`, `429 TOO_MANY_ATTEMPTS`; another or missing content type is `415` with code `INVALID_REQUEST`.
- `GET /api/guest-orders/current`: needs exactly one `MW_GUEST_ORDER` cookie (none or several is `401 AUTHENTICATION_REQUIRED`) and answers `200` with the tracked Order.
- `DELETE /api/guest-orders/current` (CSRF): always `204` with the cleared cookie; no token is needed.

Covered by `GuestOrderControllerTest` (U-B6).

Ticket 38: `POST /api/guest-orders/current/cancel` (`consumes` JSON, CSRF required). It parses the body before it reads the `MW_GUEST_ORDER` grant, as `lookup` does, so a malformed body is `400` even without a grant; then `GuestOrderService.cancel`. Success is `200` with the `TrackedOrder`.

Ticket 35: `POST /api/guest-orders/current/refund-request` (CSRF, the `MW_GUEST_ORDER` cookie). The cookie is verified first (`401 AUTHENTICATION_REQUIRED` for none, two or a bad token, even with a bad body), then the body is read with the 16 KiB reader and `OrderHistoryRequests.refundReason` (`400`), then `RefundService.submitGuest` with the grant. Answers `200` with the tracked Order, `no-store`, no cookie change. The constructor takes `RefundService`.
