# `RefundRecordRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordRegressionIT.java)

Ticket 36 IT-36-03 (written test-first): an approval alone moves nothing (R stays 0); a Refund counts once in every figure and in the next request's cap C - R; the collection cannot be voided once a Refund exists (D13); the excess an earlier Refund returned is not asked for again (D12).
