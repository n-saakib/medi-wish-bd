# `StaffOrderPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java)

Whole-request prepared-statement counts for the staff queue, the customer's history and placement (tags `integration`, `performance`), measured with Hibernate `Statistics`; the counts include the per-request authentication reads and are asserted relative to each other. Every counted request must also answer its exact status. Times are not measured (Ticket 59 owns performance acceptance). One schema seeds 50 Products; the three cases are ordered, because the queue of one item needs a schema with one Order. 3 tests.

- **Staff queue, detail and confirm (Ticket 34 IT-34-06).** A queue page costs the same for 1 and 20 items and on the Placed tab, one less past the end; a detail the same for 1 and 50 lines, a not-found detail 8 less (lines, history, reviews, assignments, collections, two revision reads and the refund requests); a confirm costs the detail plus 4 for an account Order with an email (lock, update, audit, outbox) and plus 3 for a guest.
- **History page and detail (Ticket 33 P-1).** A list of 1 Order and pages 0 and 1 of 25 cost the same, one less past the end; details of 1 and 50 lines cost the same; a not-found detail 4 less (lines, cutoff, collection and refund request).
- **Placement (Ticket 25 P-1, V6).** After a warm-up, a placement of 50 lines costs as many statements as one of 1 line, for a guest and for an account.

The query plans once printed here (V2) were observations, not assertions: on 2026-12-08 the Placed and Confirmed tabs used `ix_orders_status_placed`, and on 2026-12-07 both owner history queries used `uk_orders_account_placement`, so no index was added.
