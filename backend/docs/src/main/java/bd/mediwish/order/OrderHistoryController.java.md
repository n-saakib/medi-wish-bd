# `OrderHistoryController.java`

Source: [`src/main/java/bd/mediwish/order/OrderHistoryController.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderHistoryController.java)

The two Ticket 33 read routes (contract 4.1 to 4.4), registered only in a servlet web application:

| Route | Access | Answer |
| --- | --- | --- |
| `GET /api/user/me/orders?page={n}` | Bearer, any role (S6) | `200` page of the caller's own Orders |
| `GET /api/user/me/orders/{orderId}` | Bearer, any role | `200` details of one own Order |

The owner is only the principal's `userId` (`@AuthenticationPrincipal(expression = "userId")`); no query key, path segment or body names a User. The list hands the whole query map to `OrderHistoryRequests.page`, so any key other than one `page` is `400 INVALID_REQUEST`; the detail parses the raw path segment with `OrderHistoryRequests.orderId`, so a malformed id is the same `404 NOT_FOUND` as an unknown or foreign one, before any query. Detail query keys are ignored. `RequestCorrelationFilter` adds `no-store` and `X-Request-ID` to every answer; no cookie is set. No log statement.

Ticket 38: `POST /api/user/me/orders/{orderId}/cancel` (`consumes` JSON). Spring reads the JSON body first, so an unreadable body is `400` whatever the id; a malformed id with a readable body is `404` before the body rule; the body must be exactly `{}` (`400` otherwise). Neither answer depends on any Order; success is `200` with the account `OrderDetail`.

Ticket 35: `POST /api/user/me/orders/{orderId}/refund-request` (JSON, Bearer command). The path id is parsed first (`404 NOT_FOUND`, like an unknown Order), then the body (`refundReason`, `400`), then `RefundService.submitAccount`. Answers `200` with the account detail and `no-store`; the reason is never echoed in an error. The constructor takes `RefundService`.
