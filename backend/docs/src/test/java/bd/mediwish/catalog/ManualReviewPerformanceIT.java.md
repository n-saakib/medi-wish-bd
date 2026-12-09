# `ManualReviewPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewPerformanceIT.java)

Ticket 37 IT-37-09 (tags `integration`, `performance`; V2, AC6). Whole-request prepared-statement counts from Hibernate `Statistics`, as `StaffOrderPerformanceIT` (they include the per-request authentication reads); each measured request asserts its exact expected status (`200`, or `409`/`404` for the refusals); counts and timings are printed, no SLA (Ticket 59). 2 ordered tests:

- **Fixed costs.** A `?review=PENDING` page costs the same for 1 and 20 items and one statement less past the end; page `-1` and `1000000000` are `400`. A detail costs the same for 1 and 50 lines. An approve costs its detail plus 4 (lock, review inputs, version bump, review row) for 1 or 50 lines; a reject its detail plus 6 (lock, review inputs, cancel, review row, status change, outbox), the same for an account and a guest Order. A stale-version or unknown-Order approve stops after the lock; an already-approved one reads the review inputs too (D7).
- **V2 plans (informational).** 10,000 seeded Orders (their lines and approvals selected by the synthetic verifier, so no Order placed over HTTP in test 1 is touched), one in three flagged and some approved, `ANALYZE`, then `EXPLAIN ANALYZE` of the Review-queue page and count and the All page (`StaffOrderRepository.PAGE` and `PENDING_FILTER`), plus one timed Review-queue request.
