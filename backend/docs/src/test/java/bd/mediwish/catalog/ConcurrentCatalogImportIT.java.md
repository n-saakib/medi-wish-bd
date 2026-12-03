# ConcurrentCatalogImportIT.java

T6 (AC3) recovery test (`integration`, `recovery`). Each case starts two requests together through a `CyclicBarrier(2)`, never sleeps, runs five rounds and accepts every legal interleaving. Race requests time out after 15 s (above the 3 s socket timeout) and the executor is shut down with `shutdownNow()` in a `finally`, so a hung call fails at once instead of after two minutes. Files have one or two rows because the datasource `socketTimeout=3` fails any request that waits longer on another transaction's row lock.

- Same import id and file twice: identical reports, one `catalog_imports` row, the Product created once.
- Different ids, same creating file: one 200, one `409 IMPORT_ALREADY_APPLIED` (stored claim or the partial unique index), the Product and its `CREATED` row once.
- An import and a single edit of one Product: either the import applies and the edit gets `409 STALE_UPDATE`, or the edit wins and the import reports a `STALE` problem on `version`; the Product is at version 1 with two history rows, never a lost update.
- Two imports updating the same two Products in opposite file order: both return 200 (ascending-id lock order, no deadlock); exactly one applies and the other reports two `STALE` problems.
