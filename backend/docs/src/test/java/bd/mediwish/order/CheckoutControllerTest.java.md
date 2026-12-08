# `CheckoutControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutControllerTest.java)

Ticket 25 U-B20 and U-B21 for [`CheckoutController`](../../../../../main/java/bd/mediwish/order/CheckoutController.java.md) and the new `ApiExceptionHandler` mappings, over a standalone MVC setup with a mocked service: new Orders answer `201` and replays `200` with the exact JSON shape, only a new guest Order showing `guestPassword`; the fee read and the binding answer as specified; bad bodies and a missing binding are refused before the service, and a missing binding with an empty or unparseable body is still `403` (binding before body); `CHECKOUT_CHANGED`, `PLACEMENT_CONFLICT` (with `trackingNumber`, the only extra field) and the binding refusal map to their codes. 4 tests.

Ticket 32 adds the options read and the send route over mocked services: the created guest key set gains `passwordEmail`; the send answers `SENT` and replays, maps unavailable, `401`, `429` and `ID_CONFLICT`, refuses extra `email`/`to` keys and bad bodies with `400`, needs the binding (`403`) and JSON (`415`).
## Ticket 27 online payment start

Summaries carry `PLACED` and `COD`; the bad-body case now uses the lower-case `online` (an exact `ONLINE` is valid since Ticket 27).
