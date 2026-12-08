# `StaffOrderControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderControllerTest.java)

Ticket 34 U-B5 for [`StaffOrderController`](../../../../../main/java/bd/mediwish/order/StaffOrderController.java.md) through `WebTestFixtures.catalogMvc` with a mocked service: the queue, detail and confirm answer the exact contract JSON with `no-store`; a bad query or body is `400 INVALID_REQUEST` and `text/plain` is `415` before the service is called; a malformed id and an absent Order give the same `404 NOT_FOUND`; a refused confirm is `409 STALE_UPDATE`. 4 tests.

Ticket 45: the mocked detail answer includes `guestAccess`.
