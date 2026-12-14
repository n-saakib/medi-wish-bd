# `RefundRecordIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordIT.java)

Ticket 36 IT-36-01 (written test-first): the manual Refund record on real PostgreSQL, on the fixture collected 1,040.00 with 200.00 approved. One Refund per approval: recording completes the request and closes the unrecorded rest. Rows cover the accepted record and its evidence, the customer account and guest views, a short record with its required note, amount, date, evidence and note validation, no approved request, the money date apart from the entry time, a full refund, the Refunds to send queue, the check order and the record floor at an excess. Every refusal writes nothing and is paired with an accepted command. The JVM zone is pinned to UTC so a default-zone date bug cannot hide behind Asia/Dhaka. Run through `RefundTestApi`; failsafe, run by the user against the test cluster.
