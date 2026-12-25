# `CheckoutControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutControllerTest.java)

Ticket 25 U-B20 and U-B21 for [`CheckoutController`](../../../../../main/java/bd/mediwish/order/CheckoutController.java.md) and its `ApiExceptionHandler` mappings, over a standalone MVC setup with a mocked service: new Orders answer `201` and replays `200` with the exact JSON shape, only a new guest Order showing `guestPassword`; a replay reports the Order as stored now (`CANCELLED`, Ticket 38 U-B9); the fee read and the binding answer as specified; bad bodies and a missing binding are refused before the service, and a missing binding with an empty or unparseable body is still `403` (binding before body); `CHECKOUT_CHANGED`, `PLACEMENT_CONFLICT` (with `trackingNumber`, the only extra field) and the binding refusal map to their codes.

Ticket 32: the options read and the send route. The created guest key set includes `passwordEmail`; the send answers `SENT` and replays, maps unavailable, `401`, `429` and `ID_CONFLICT`, refuses extra `email`/`to` keys and bad bodies with `400`, and needs the binding (`403`) and JSON (`415`).

Messages are read from the `Locale.ROOT` bundle, so the result does not depend on the JVM's default language. 6 tests.

Ticket 78: the guest placement passes the request's remote address to the service.
