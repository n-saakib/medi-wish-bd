# `ReportPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportPerformanceIT.java)

Ticket 50 IT-50-09 (performance), written test-first: a read costs the authentication statements plus one for 0, 1, 50 and 5,000 Orders and for any range length; the body stays under 1 KB. At the K16 volume (100,000 Orders, 80,000 collections, 2,000 Refunds, seeded by SQL) it prints the timings and the `EXPLAIN (ANALYZE, BUFFERS)` plans of the production `ReportRepository.SUMMARY` (read by reflection) for a 30-day and a 366-day range. No time limit is pinned (Ticket 59), but a read over the harness's 3 s `socketTimeout` fails.
