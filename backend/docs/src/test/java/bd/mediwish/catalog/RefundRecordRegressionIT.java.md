# `RefundRecordRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordRegressionIT.java)

Ticket 36 IT-36-03 (tag `regression`): a Refund counts once. The same record sent again writes nothing; over several cycles it counts once in every figure and in the next request's cap C - R, the collection cannot be voided once a Refund exists (D13) and a full refund leaves nothing to ask for.
