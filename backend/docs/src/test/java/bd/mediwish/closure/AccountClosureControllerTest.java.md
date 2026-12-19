# `AccountClosureControllerTest.java`

Source: [`src/test/java/bd/mediwish/closure/AccountClosureControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/AccountClosureControllerTest.java)

Standalone MockMvc tests of `AccountClosureController` through `WebTestFixtures.catalogMvc` with a mocked service (Ticket 46 U-B5): the request and the progress read answer exactly `state`, `requestedAt`, `openItems` (microsecond ISO instant, null time while active) and pass the password untrimmed with the principal as the only owner; a whitespace-only password reaches the service (counted there as `CURRENT_PASSWORD_INVALID`); 1 and 128 characters pass, 0 and 129 are `400 INVALID_REQUEST`; missing or extra keys, non-string values, non-object, `null`, malformed and empty bodies are `400` before any service call; `text/plain` and a missing content type are `415`; `409 ACCOUNT_CLOSING` uses the bounded envelope. 7 tests.

Ticket 47 (U-B4): a completed request answers the same three keys with `CLOSED`, the request time and `openItems` 0. 8 tests.
