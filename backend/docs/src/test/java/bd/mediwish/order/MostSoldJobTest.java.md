# `MostSoldJobTest.java`

Source: [`src/test/java/bd/mediwish/order/MostSoldJobTest.java`](../../../../../../../src/test/java/bd/mediwish/order/MostSoldJobTest.java)

Ticket 49 U-B2 (UT-49-02), written test-first: the job's decisions with a mocked `EntityManager`, fake `READ COMMITTED` transactions and a mocked `CatalogVersion`, no database. `CALCULATE` is checked as text (the shared `RevisionSql` constants, Delivered Orders by placed time, active collection, no status-change or refund table); a not-due run touches nothing; a locked run row (another instance) is a quiet `false`; a due run locks, deletes, inserts, updates the run row and marks the catalog changed once and last in one transaction; a failure rolls back, logs only `Most Sold recalculation failed: <ExceptionClass>` (no message) and returns `false`; the worker flag gates only the scheduled `poll()`. Counting itself is proved on PostgreSQL by `MostSoldIT`.
