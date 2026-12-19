# `MostSoldPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldPerformanceIT.java)

Ticket 49 E2E-49-20 (tag `performance`, no SLA), written test-first, with `socketTimeout=3`: a run is exactly four prepared statements for 0, 1, 1,000 and 50,000 Order lines (the last prints its time); the staff read costs the authentication statements plus two; the public read costs the same for one listed Product as for ten and its count is printed so the first green run can pin it; both bodies hold at most ten items in under 8 KB; reads never run the job and the report and work-queue reads cost what they did before. The volume is seeded by `ReportTestApi.bulkSales` (50,000 Orders for the count cases, 50,000 more before the plans, so the plans are taken at 100,000 Orders, the K12 volume); the `EXPLAIN (ANALYZE, BUFFERS)` plans of `MostSoldJob.CALCULATE` (in a rolled-back transaction) and `MostSoldRanking.TOP` are printed as evidence, not asserted.

Implementation run 2026-12-19: the public read measured 5 statements (for 1 and for 10 listed Products), now pinned in E2E-49-20c; the staff read is the 3 authentication statements plus `RUN` and `TOP`.
