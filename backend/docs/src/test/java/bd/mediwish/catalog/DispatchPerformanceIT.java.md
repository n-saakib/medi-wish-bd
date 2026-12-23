# `DispatchPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchPerformanceIT.java)

Ticket 37 IT-37-09 and Ticket 40 IT-40-07 (tags `integration`, `performance`; V2, AC6; no SLA): whole-request prepared-statement counts from Hibernate `Statistics`, as `StaffOrderPerformanceIT` (they include the per-request authentication reads); each measured request asserts its exact status. 2 ordered tests (the first needs a schema with exactly one flagged Order):

- **Review.** A `?review=PENDING` page costs the same for 1 and 20 items and one statement less past the end; a detail costs the same for 1 and 50 (`MAX_LINES`) lines. An approve costs its detail plus 4 (lock, review inputs, version bump, review row) for 1 or 50 lines; a reject its detail plus 6 (lock, review inputs, cancel, review row, status change, outbox), the same for an account and a guest Order. A stale-version or unknown-Order approve stops after the lock; an already-approved one reads the review inputs too (D7).
- **Dispatch.** `ready`, `assignment` and pickup cost the same for 1 and 50 lines, with other Orders assigned meanwhile; the staff detail with two assignments costs as an unassigned one (the assignments read is one statement, counted in `StaffOrderPerformanceIT`).

The delivery list's count for a full page against a page of one is in `DeliveryOrderViewIT`.
