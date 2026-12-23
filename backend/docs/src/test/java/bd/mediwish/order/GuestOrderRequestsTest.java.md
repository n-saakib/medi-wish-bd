# `GuestOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java)

Ticket 30 U-B1 for [`GuestOrderRequests`](../../../../../main/java/bd/mediwish/order/GuestOrderRequests.java.md): display forms (lower case, spaces, password hyphens, Bengali digits in the Tracking Number) normalize to the stored forms and `Lookup.toString` shows neither value; a body that is not exactly the two text keys is `400`, with one bad Tracking Number to show the shape rule applies (the shapes are [`TrackingNumbersTest`](TrackingNumbersTest.java.md)'s); bad password shapes, including non-ASCII look-alikes and Bengali digits (the password is never mapped), are `400`.

Ticket 38 U-B2: the guest cancel body is exactly `{}`; malformed JSON and any key are `400`.
