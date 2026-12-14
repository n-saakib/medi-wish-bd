# `StaffOrderPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java)

Ticket 34 IT-34-06 (tags `integration`, `performance`), Hibernate statistics over whole requests (3 of the counted statements are the per-request authentication reads). Observed on 2026-12-08: queue 5 for 1 and for 20 items (4 past the end); detail 6 for 1 and for 50 lines (4 not found); confirm 10 for an account Order with an email (detail + 4: lock, update, audit, outbox) and 9 for a guest (detail + 3); a refused confirm 4. The counts are asserted relative to each other.

V2 (informational, printed): with 10,000 seeded Orders (three in four `PLACED`) after `ANALYZE`, `EXPLAIN (ANALYZE)` showed the Placed tab as an Index Scan and the Confirmed tab as an Index Scan Backward on `ix_orders_status_placed` (about 0.1 ms each), and the All tab as a top-N heapsort over a sequential scan in about 4 ms, inside the 50 ms budget.

Ticket 37: a not-found detail costs `detailOne - 3` (the reviews read is skipped too); the V2 page SQL follows the new `PAGE` query and the counts use the `orders o` alias.

Ticket 40: a not-found detail costs `detailOne - 4`, since the assignments read is skipped too.

Ticket 42 (W17): the detail reads the collection list too, so a missing Order costs `detailOne - 5` statements.

Ticket 39: a missing Order skips seven reads (`detailOne - 7`): lines, history, reviews, assignments, collections and the two revision reads.

Ticket 35 (W21): the staff detail pin accounts for the refund reads: a missing Order costs `detailOne - 6` statements.
