# `StaffOrderControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderControllerTest.java)

[`StaffOrderController`](../../../../../main/java/bd/mediwish/order/StaffOrderController.java.md) through `WebTestFixtures.catalogMvc` with a mocked service (Ticket 34 U-B5, 35, 36, 37, 39, 41, 42, 43 and 52).

- The queue and detail answer the contract JSON with `no-store`; each queue filter and the page reach the service as their own argument.
- One row for each command route, refund review twice: the parsed body and the actor reach the matching service method and the answer is its detail.
- A bad body, non-JSON type or malformed id stops before the service (`400`, `415`, `404`); so does a bad query.
- Service refusals answer `409`, `404` and, where the service checks the body, `400`, with no entered text, amount or Order id in the error.
- A malformed id and an absent Order give the same `404`; the own-Order refund refusal is the wrong-role `403`.
