# `MostSoldJob.java`

The nightly Most Sold recalculation (Ticket 49 D1-D6, D9, D11). A public `@Component` for servlet applications only (the `NotificationWorker` precedent); it is public so integration tests in other packages can fetch the bean and call `runIfDue`. `poll()` is the `@Scheduled(fixedDelay = app.most-sold.check-interval)` entry and does nothing when `worker-enabled` is false.

`runIfDue(Instant now)` (microsecond-truncated) returns whether it recalculated:

1. Before `run-at` (Dhaka) it returns `false` and touches nothing.
2. One READ COMMITTED transaction: `LOCK` reads `most_sold_runs` row 1 `FOR UPDATE SKIP LOCKED`. No row means another instance is running, so it returns `false` quietly (no wait, no log). It rechecks `MostSoldWindow.due` against the stored business date, so a run already done today, or recorded for a later date, returns `false`.
3. `DELETE` the stored ranking, run `CALCULATE` for `MostSoldWindow.of(today)`, `UPDATE` the run row (business date, window instants, `computed_at`), then `CatalogVersion.markChanged()` so the cached public home read changes when the transaction commits. The ranking is replaced completely, so a rerun yields the same rows and nothing is counted twice.
4. Any `RuntimeException` rolls everything back (the previous ranking and run row stay), logs only `Most Sold recalculation failed: <exception simple class name>` at WARN and returns `false`; the date is unchanged, so the next poll retries. A success logs `Most Sold recalculated`. No Product, Order, count or SQL text is logged.

`CALCULATE` sums `RevisionSql.QUANTITY` over `RevisionSql.LINE_JOIN` per Product for Orders that are `DELIVERED`, have an active `cod_collections` row (`voided_at IS NULL`, an `EXISTS` so nothing multiplies) and were placed in the window, keeping only totals above 0. Reductions before dispatch therefore apply, cancelled, returned and failed Orders never match, Sale Units are not converted, and refunds and status changes are never read, so money never subtracts quantities. Every statement is an `EntityManager` native query, so the tests' statement counter sees exactly four (lock, delete, insert, update).

A previously Delivered parcel later confirmed returned is not handled: release 1 records no such evidence (accepted limitation OQ2).
