# `OrderHistoryControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryControllerTest.java)

Ticket 33 U-B6: the two routes over a mocked `OrderHistoryService` in the standalone web slice with the real `ApiExceptionHandler` and `RequestCorrelationFilter`. The list and detail bodies are exactly contract 4.2/4.3, `no-store`, no `Set-Cookie`, and the service receives the principal's id; a detail query key (`userId`) is ignored. A bad or repeated `page` and other keys are `400 INVALID_REQUEST` before the service (the full table is [`OrderHistoryRequestsTest`](OrderHistoryRequestsTest.java.md)'s). A malformed id, an upper-case id and a service `OrderNotFoundException` give byte-identical `404 NOT_FOUND` bodies apart from `requestId`; the malformed ones never reach the service. `OrderHistoryAccessIT` owns the four-way identity over HTTP.

Ticket 38: the `OrderDetail` fixture and the expected JSON carry `cancellation` after `status`.

Ticket 39: the whole-body pin carries `originalQuantity` and `originalTotal`.

Ticket 35 U-B6: the detail JSON ends with `payment`; the refund route parses the path id before the body, refuses bad bodies with `400` and `415` before the service, maps an unknown Order to the malformed-id `404` body and passes `409` through, never echoing the reason.

Merge with Ticket 38 (2026-12-13): the refund fixture is a Delivered `OrderDetail` with `cancellation` `NONE`.

Ticket 36: the expected `payment` JSON gains `"refunded":"0.00"`.
