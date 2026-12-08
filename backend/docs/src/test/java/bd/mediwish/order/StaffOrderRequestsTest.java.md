# `StaffOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java)

Ticket 34 U-B1 for [`StaffOrderRequests`](../../../../../main/java/bd/mediwish/order/StaffOrderRequests.java.md): the queue accepts no query, either status and canonical pages up to 999,999,999, and refuses other keys, repeated or empty values, lower case, unknown statuses and non-canonical pages; only a lower-case canonical UUID names an Order; the confirm body is exactly one integral `version` from 0 to 2^53-1 (strings, fractions, exponent forms, `null`, negatives, extra keys, arrays and scalars are refused). 3 tests.
