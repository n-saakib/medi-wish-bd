# `RefundRecordRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordRecoveryIT.java)

Ticket 36 IT-36-06 (written test-first): a failure at commit after the Refund row, the request update, the Order version bump or the outbox row rolls the whole record back (request still `APPROVED`, no Refund, version and collected money unchanged, no notice) and the retry at the same version succeeds once; a connection lost while a record waits for the Order lock writes nothing and the retry succeeds once; a recorded Refund survives a restart with its figures and its notice is delivered once. Commit triggers are installed after the fixtures (barriers as IT-35-07).
