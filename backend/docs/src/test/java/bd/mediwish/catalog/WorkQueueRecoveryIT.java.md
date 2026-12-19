# `WorkQueueRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueRecoveryIT.java)

Ticket 48 IT-48-08 (recovery): a cut database connection gives a bounded `500 INTERNAL_ERROR` and the next read is `200` with unchanged counts; a statement held past the `socketTimeout=3` gives the same answer within the bound; a restart keeps every figure; and failed messages count only delivered-then-failed events. There is no server cache, so the cache row is not applicable.
