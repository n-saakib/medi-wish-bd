# `StaffOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java)

Unit tests for [`StaffOrderRequests`](../../../../../main/java/bd/mediwish/order/StaffOrderRequests.java.md) (Ticket 34 U-B1, 35, 36, 37, 38, 39, 40, 41, 42, 43, 52 and 65). The Order id is the shared parser that `OrderHistoryRequestsTest` covers.

- Queue: at most one of the `status`, `review`, `collection`, `messages` and `refund` filters and a canonical page; every pair, repeated key, unknown key or value is refused.
- Every body parser takes exactly its own keys and refuses a missing or extra one, a non-object and no body; the version is a JSON integer from 0 to 2^53-1.
- Free text is stripped and holds 1 to 500 UTF-16 units without control characters or unpaired surrogates, in every text field (each body accepts 500); only the collection and refund record notes may be `null`.
- Field rules: the delivery person id, the two cancellation reason codes, revision lines (1 to 50 distinct, quantity 0 to 98), canonical positive amounts (Bengali digits included), collection time, refund date and single-line reference, and an amount exactly on a refund approval.
- No text form holds an entered reason, note, amount, date, reference, line or quantity.
