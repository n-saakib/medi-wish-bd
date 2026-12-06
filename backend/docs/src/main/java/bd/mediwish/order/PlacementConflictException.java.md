# `PlacementConflictException.java`

Source: [`src/main/java/bd/mediwish/order/PlacementConflictException.java`](../../../../../../../src/main/java/bd/mediwish/order/PlacementConflictException.java)

Signal for `409 PLACEMENT_CONFLICT` (Ticket 25): the placement identity already holds an Order with a different request fingerprint. It carries only that Order's `trackingNumber()`, which `ApiExceptionHandler` adds to the error envelope; it has no message, so nothing reaches a log.
