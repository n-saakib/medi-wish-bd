# `GuestOrderSearchPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderSearchPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderSearchPerformanceIT.java)

Ticket 44 IT C8: whole-request prepared-statement counts (a search costs what a Ticket 34 queue page costs, one less past the end or with no match, the same for 1 or 25 matches) and `EXPLAIN (ANALYZE)` output over 10,000 seeded guest Orders for the mobile-filtered and unfiltered pages and counts. The plans are printed as evidence, not asserted; the unfiltered page scans guest Orders and sorts (accepted at launch scale; Ticket 59 owns load).
