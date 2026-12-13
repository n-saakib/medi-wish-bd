# `RefundPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundPerformanceIT.java)

Ticket 35 IT-35-09 (tag `performance`, written test-first, no SLA): prepared-statement counts for the Refunds tab with 1, 20 and 1,000 pending Orders and the staff detail with 1 and 50 requests (seeded by SQL `generate_series`); plain-shape detail, approve, reject and submit constant with earlier requests; the floor shape one statement more; no added statement for `ownOrder` or `earlierRejectionReason`; record and void counts printed for the W21 pins.
