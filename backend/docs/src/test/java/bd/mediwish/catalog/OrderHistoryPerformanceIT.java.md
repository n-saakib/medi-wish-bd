# `OrderHistoryPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderHistoryPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderHistoryPerformanceIT.java)

Ticket 33 P-1 (tagged `performance`):

- **Fixed statement counts.** Hibernate `Statistics` around one HTTP read (the Bearer session and role checks included): a list of 1 Order and pages 0 and 1 of 25 Orders cost the same; a page past the end costs one less (no page query); details of 1 and 50 lines cost the same; a not-found detail costs two less (no lines query and no Ticket 38 cancellation cutoff read). Counts and times are printed (5/4 statements on 2026-12-07); timings are informational (Ticket 59).
- **V2 (informational).** Seeds 100 copies of a registered User (row and role copied through `jsonb_populate_record`), 2,000 account Orders over them and 2,000 guest Orders, runs `ANALYZE`, and prints `EXPLAIN` of the count and page queries for one owner. Observed 2026-12-07: both use a Bitmap Index Scan on `uk_orders_account_placement`, so no index or changeset is needed (D9).

Ticket 35 (W21): the account detail reads the payment and refund too: a missing Order costs `detailOne - 3` statements.

Merge with Ticket 38 (2026-12-13): a missing Order skips four statements (lines, Ticket 38's cutoff, the collection and the refund request), so it costs `detailOne - 4`.
