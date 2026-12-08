# `GuestOrderSearchRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java)

Ticket 44 U1 for [`GuestOrderSearchRequests`](../../../../../main/java/bd/mediwish/order/GuestOrderSearchRequests.java.md): the empty body, each filter alone and together, the accepted mobile forms (`+880 1711-000000` and others) and refused ones (wrong length, letters, misplaced `+`, `.`, `()`, non-ASCII digits), Tracking Number case and forbidden letters, explicit `null`, non-string filters, the 32-accepted and 33-refused length limit for both filters, blank, duplicate keys (last wins, as observed), unknown keys, bad pages and non-object bodies.
