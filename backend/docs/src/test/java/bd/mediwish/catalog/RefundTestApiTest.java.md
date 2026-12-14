# `RefundTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundTestApiTest.java)

Unit tests of the pure parts of `RefundTestApi`: body key order, paths, the log-secret guard below 100.00, and the customer and staff `payment` checks accepting consistent examples and refusing each deviation.

Ticket 36 (test-first): pins the new helpers (body key order and nulls, Dhaka date helpers, the record and customer payment checks and the staff payment check with `refund`, `refunded` and the record floor) against synthetic payloads, including each way a payload can break the contract.
