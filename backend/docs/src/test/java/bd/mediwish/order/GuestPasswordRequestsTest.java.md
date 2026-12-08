# `GuestPasswordRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestPasswordRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestPasswordRequestsTest.java)

Ticket 45 unit test for [`GuestPasswordRequests`](../../../../../main/java/bd/mediwish/order/GuestPasswordRequests.java.md): a valid body parses with sorted methods and a stripped note; every other shape (missing or extra keys, bad or non-string ids, fractional, zero, negative and over-range versions, empty, duplicate, unknown or over-long method lists, unknown outcomes, blank, over-long and control-character notes, non-object bodies) is `InvalidRequestException`; the command's text form omits the note. 3 tests.
