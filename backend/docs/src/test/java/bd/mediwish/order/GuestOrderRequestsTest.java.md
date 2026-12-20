# `GuestOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java)

Ticket 30 U-B1 for [`GuestOrderRequests`](../../../../../main/java/bd/mediwish/order/GuestOrderRequests.java.md): display forms (lower case, spaces, password hyphens) normalize to the stored forms; a body that is not exactly the two text keys, bad Tracking Number shapes and bad password shapes (including non-ASCII look-alikes, written as escapes) are `400`; `Lookup.toString` shows neither value. 5 tests.

Ticket 38 U-B2: the guest cancel body is exactly `{}`; malformed JSON and any key are `400`.

## Ticket 65 (Bangla default)

Ticket 65 U-B8: the lookup Tracking Number maps Bengali digits (`MW-৭K৩Q-৯২XD` gives `MW-7K3Q-92XD`) while a guest password with a Bengali digit, or a Tracking Number with a Bengali letter, is still refused. The tracking mapping is red until T4; the password refusal passes today.
