# `MostSoldRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldRecoveryIT.java)

Ticket 49 E2E-49-18 (tags `integration`, `recovery`), written test-first with `socketTimeout=3`: a connection cut (the application's datasource goes through `DisconnectableTcpProxy`, the holder connects directly) while the run waits at the Catalog version barrier, and a `LOCK TABLE most_sold_products IN SHARE MODE` held past the timeout, each leave the run row, ranking and staff body (old `calculatedAt`) unchanged, log one warning with an exception class name only (no Product, Order or count), and the first call after the cause is gone succeeds within a bound with the rows a clean run gives (no duplicate counting); a restart with the worker on catches up at its next poll.
