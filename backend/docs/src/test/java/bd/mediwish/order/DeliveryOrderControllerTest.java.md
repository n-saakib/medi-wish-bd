# `DeliveryOrderControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderControllerTest.java)

Ticket 41 U-B6 for the delivery routes (MockMvc, service mocked): delivered and failed answer the item with `Cache-Control: no-store`; bad bodies are `400` before the service; service refusals map to `409 STALE_UPDATE` and `404 NOT_FOUND`; a malformed id is the same `404`.

Ticket 43: the `Item` fixture carries the new trailing `cancellationRequested` flag.
