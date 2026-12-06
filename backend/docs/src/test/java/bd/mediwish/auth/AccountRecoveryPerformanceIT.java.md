# `AccountRecoveryPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryPerformanceIT.java)

## Purpose

Ticket 07 sanity check (`integration`, `sanity`) of request-wide statement counts with Hibernate statistics, as `AdminProfilePerformanceIT` does. The recovery overview is measured with one history row and again after 30 synthetic `NOT_VERIFIED` rows are inserted by SQL (the response returns the 20 newest): both counts must be equal and at most 8, so the history has no N+1. A confirmed check, an unconfirmed check and a completion are measured as observations (each positive and at most 20). Statistics are cleared just before each request and their previous setting restored in `finally`; only counts are printed (`T07 statements: ...`), no timings. Ticket 59 owns load targets.

Observed on 2026-12-06: overview with 1 row 6, with 20 rows 6, confirmed check 11, unconfirmed check 10, completion 8.
