# `GuestOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java)

Ticket 30 U-B1 for [`GuestOrderRequests`](../../../../../main/java/bd/mediwish/order/GuestOrderRequests.java.md): display forms (lower case, spaces, password hyphens) normalize to the stored forms; a body that is not exactly the two text keys, bad Tracking Number shapes and bad password shapes (including non-ASCII look-alikes, written as escapes) are `400`; `Lookup.toString` shows neither value. 5 tests.
