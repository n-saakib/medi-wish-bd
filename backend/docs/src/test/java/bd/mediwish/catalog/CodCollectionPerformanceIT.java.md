# `CodCollectionPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionPerformanceIT.java)

Ticket 42 IT-42-09 (tags `integration`, `performance`; no SLA): Hibernate prepared-statement counts, printed as evidence. The `collection=DUE` page costs the same for one item and for twenty; the staff detail costs the same for an uncollected Order, one active entry and three entries, and a missing Order costs five statements less than the detail (exact: `StaffOrderPerformanceIT` pins four through Ticket 41 and plan K18/W17 move it to five for the one new collections read).

Ticket 39: the missing-Order pin moves from `- 5` to `- 7` with the `REVISIONS` and `REVISION_CHANGES` reads.

Ticket 35 (W21): a missing Order costs `uncollected - 6` statements on the staff detail, which now reads refunds.
