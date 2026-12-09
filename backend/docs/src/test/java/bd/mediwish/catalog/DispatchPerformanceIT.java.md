# `DispatchPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchPerformanceIT.java)

Ticket 40 IT-40-07 (tags `integration`, `performance`; AC6; no SLA): whole-request prepared-statement counts from Hibernate `Statistics`, as `ManualReviewPerformanceIT`; counts and times are printed. 3 ordered tests:

- **Commands and detail.** `ready`, `assignment` and pickup cost the same for 1 and 50 (`MAX_LINES`) lines, with other Orders assigned meanwhile; the staff detail with two assignments costs as an unassigned one (the assignments read is one statement, counted in `StaffOrderPerformanceIT`).
- **Delivery list.** A page of 20 items costs as a page of 1.
- **Seeded plans (informational).** 10,000 synthetic Orders across five statuses, Ready and Out ones spread over four DeliveryPeople, are inserted by SQL and analyzed; `EXPLAIN (ANALYZE)` of the delivery page and count queries and one list request time are printed for the evidence, not asserted.
