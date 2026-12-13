# `GuestOrderControllerTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderControllerTest.java)

Ticket 30 U-B6 for [`GuestOrderController`](../../../../../main/java/bd/mediwish/order/GuestOrderController.java.md) through MockMvc with the real error handler: success sets the cookie with `204`; refused lookups map to their envelopes without a cookie; a non-JSON or bad body is refused before the service; the read needs exactly one access cookie; ending access clears the cookie.

Ticket 38: the `TrackedOrder` fixture and the expected JSON carry `cancellation` after `status`.

Ticket 39: the whole-body pin carries `originalQuantity` on the line and `originalTotal` on the summary.
