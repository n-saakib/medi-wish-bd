# `RefundPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundPerformanceIT.java)

Ticket 35 IT-35-09 (tag `performance`, written test-first, no SLA): prepared-statement counts for the Refunds tab with 1, 20 and 1,000 pending Orders and the staff detail with 1 and 50 requests (seeded by SQL `generate_series`); plain-shape detail, approve, reject and submit constant with earlier requests; the floor shape (C31) detail and approve one statement more (`excessOpenedForActive`) and reject two (that check and the D14 deferred excess insert); the 50-request staff body, seeded with two 500-unit 3-byte reasons per earlier request, sized above 147,000 bytes and under the 512 KiB frontend bound (W19); no added statement for `ownOrder` or `earlierRejectionReason`; record and void counts printed for the W21 pins.

Ticket 36 W20: a reject on the floor shape costs `reject + 3` statements (completedSum, excessOpenedForActive, the deferred excess insert); reads and approve (`approve + 1`) are unchanged in relation.
