# `AccountClosureControllerTest.java`

Source: [`src/test/java/bd/mediwish/closure/AccountClosureControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/AccountClosureControllerTest.java)

Standalone MockMvc tests of `AccountClosureController` over a mocked service (Ticket 46 U-B5). The request and the progress read answer exactly `state`, `requestedAt` and `openItems` (null time while active), with the principal as the only owner and the password untrimmed. Bad bodies, a JSON array, string or `null`, text after the object, single quotes and a leading NUL among them, (`400`) and a `text/plain` or missing content type (`415`) never reach the service; 1 and 128 characters pass. A closing account is `409 ACCOUNT_CLOSING`, and a password of spaces reaches the service and answers `400 CURRENT_PASSWORD_INVALID`.
