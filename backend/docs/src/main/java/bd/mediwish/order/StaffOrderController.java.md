# `StaffOrderController.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderController.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderController.java)

The three Ticket 34 staff routes (contract 4.1 to 4.5), registered only in a servlet web application:

| Route | Access | Answer |
| --- | --- | --- |
| `GET /api/staff/orders?status=&page=` | Moderator, Admin | `200` queue page |
| `GET /api/staff/orders/{orderId}` | Moderator, Admin | `200` detail |
| `POST /api/staff/orders/{orderId}/confirm` | Moderator, Admin (Bearer command) | `200` updated detail |

The queue hands the whole query map to `StaffOrderRequests.queue`. The detail and the confirm parse the raw path segment first, so a malformed id is the same `404 NOT_FOUND` as an unknown one, before the body is read or any query runs. The confirm `consumes` JSON only (another `Content-Type` is `415`), reads the body as a `JsonNode` for `StaffOrderRequests.confirmVersion`, and passes the principal's `userId` as the audit actor. `RequestCorrelationFilter` adds `no-store` and `X-Request-ID`; no cookie is set. No log statement. Covered by `StaffOrderControllerTest` (U-B5) and the ITs.

Ticket 37 adds `POST /api/staff/orders/{orderId}/approve` (body exactly `{"version": n}`) and `POST /api/staff/orders/{orderId}/reject` (body exactly `{"version": n, "reason": "..."}`), both `application/json`, both answering the staff detail; the actor is the principal. The queue accepts `review=PENDING` (D12). Refusals: `400 INVALID_REQUEST`, `404 NOT_FOUND`, `409 STALE_UPDATE`, `415`.

Ticket 40:

- `GET /api/staff/delivery-people`: the eligible delivery people for the picker.
- `POST /api/staff/orders/{orderId}/ready` and `POST /api/staff/orders/{orderId}/assignment` (JSON only): parse the Order id first (malformed is the same `404` as the detail), then the body with `StaffOrderRequests.dispatch`, then call `ready` or `reassign`; both answer the staff detail. The `/api/staff/orders` handler inventory is now nine routes.

Ticket 41 adds `POST /api/staff/orders/{orderId}/retry` (`{"version", "deliveryPersonId"}`, as ready), `POST …/returned` (`{"version"}`) and `POST …/failed` (`{"version", "note"}`, OD3). Each answers `200` with the staff detail; a bad body `400` before the service; refusals `409` or the Ticket 34 `404`.

Ticket 52:

- `GET /api/staff/orders?messages=FAILED[&page=n]` lists the Orders with an open failed or uncertain customer message, in the unchanged `QueuePage` shape. The per-Order messages and the follow-up are in [`StaffCustomerMessagesController`](../notification/StaffCustomerMessagesController.java.md), which, with Ticket 41's three commands, brings the `/api/staff/orders` handler inventory to fourteen routes.

Ticket 42 (OD1, OD6, OD9):

- The queue passes the `collection=DUE` filter (Cash to record) to the service.
- `POST /api/staff/orders/{orderId}/collection` (`{"version", "amount", "collectedAt", "note"}`) and `POST …/collection/void` (`{"version", "reason"}`), JSON only: parse the Order id first (malformed is the same `404`), then the body with `StaffOrderRequests.collection` or `voidCollection`, then call `recordCollection` or `voidCollection`; each answers `200` with the staff detail. A bad body is `400` before the service; refusals are `409 STALE_UPDATE`, the Ticket 34 `404`, or `400` for a time or note refused after the lock. The `/api/staff/orders` handler inventory is sixteen routes with Ticket 52's two, seventeen with Ticket 38's cancel.
- With both tickets the queue passes `status`, `reviewPending`, `collectionDue`, `failedMessages` and `page`.

Ticket 38: `POST /api/staff/orders/{orderId}/cancel` (`consumes` JSON): malformed id `404`, then the body (`400`), then `StaffOrderService.cancel`; `200` with the staff `OrderDetail`.

Ticket 39: `POST /api/staff/orders/{orderId}/revise` (JSON only, `415` otherwise) parses the body with `StaffOrderRequests.revise`, passes the authenticated actor and answers the revised staff detail with `no-store`. Covered by `StaffOrderControllerTest` and `OrderRevisionIT`.

Ticket 35: `POST /api/staff/orders/{orderId}/refund/review` (Moderator and Admin) parses the path id, then `StaffOrderRequests.refundReview`, and answers the staff detail; the own-Order refusal is `403 ACCESS_DENIED` with the wrong-role body [OD13]. The queue takes `refund=PENDING`. `GET /{orderId}` passes the actor so the detail can set `ownOrder`. With Ticket 38's cancel, the staff route inventory is eighteen.

Ticket 36 (A2, A3): `POST /api/staff/orders/{orderId}/refund/record` (JSON only) parses the body with `StaffOrderRequests.refundRecord` and answers the refreshed staff detail; the queue passes the `refund` filter value (`PENDING` or `APPROVED`) instead of a flag.

Ticket 43 (D3, D19): `POST /api/staff/orders/{orderId}/cancellation-request` (`requestCancellation`) and `POST /api/staff/orders/{orderId}/cancellation-request/notes` (`coordinationNote`), both `application/json` only (`415` otherwise), Moderator and Admin, Bearer without CSRF, answering the staff `OrderDetail` with `Cache-Control: no-store`. Body errors are `400 INVALID_REQUEST` before the service; a refusal is `409 STALE_UPDATE` and an unknown or malformed id `404 NOT_FOUND`, none echoing a note. Covered by `StaffOrderControllerTest`, `RouteSecurityTest`, `CancellationRequestIT` and `RouteAccessIT`.
