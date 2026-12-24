# `LaunchRestartIT.java`

Source: [`src/test/java/bd/mediwish/catalog/LaunchRestartIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/LaunchRestartIT.java)

Ticket 56 IT-56-01 (AC3; tags `integration`, `regression`, `recovery`): one restart with an Order at every stage of the launch journey loses nothing. One test method on real PostgreSQL 18, started with `DiscountTestApi.start(15, MovableReportCalendar.class, ControlledNotificationProviders.class)` and `ReportTestApi.stack`.

1. **Eight Orders, notices unsent.** Placed (guest), approved after review (confirmed), revised, Ready, Out for Delivery, Failed, Delivered and uncollected, and collected with an approved unsent refund. Every Customer is made without an email (`customer(false)`), so each notice has one SMS delivery. The worker has not run: no delivery row, no provider call, unsent outbox events.
2. **Captured.** Tracking number, status and version of each Order; an `md5` of every row of `orders`, `order_lines`, `order_status_changes`, `order_reviews`, `order_assignments`, `order_revisions`, `order_revision_lines`, `cod_collections`, `refund_requests`, `refunds` and `outbox_events`; the `databasechangelog` ids, files and checksums; the report for yesterday to tomorrow (Dhaka), equal to the SQL oracle, eight Orders.
3. **One restart.** `ReportTestApi.restart()` (a new calendar bean, so the report date is pinned again); staff and delivery sessions are signed in again.
4. **Unchanged.** Statuses and versions, the table hashes, the changelog, the report for both staff roles, no delivery row, no provider call; replaying the original guest placement is `200` with no password and no new Order or notice row.
5. **Finished.** Every Order is driven to Delivered, collected, with the approved refund recorded once, through the real routes. The first command of each Order is sent at its pre-restart version (`200`, version plus one), then sent again at that version: `409 STALE_UPDATE`, nothing written. The report at the end equals the oracle: eight Orders, collected equal to the payable totals, refunded `5.00`.
6. **Drained.** The test's own loop calls `NotificationTestApi.runOnce` at advancing times until `openWork()` is zero (a pass fans out at most `batch-size` events and sends at most `batch-size` deliveries, so more than one pass is needed). Every delivery is `SENT`, the provider calls carry each stored dedupe key exactly once (read from `ControlledNotificationProviders.calls()`, never `drain()`, which clears the record), and one extra pass sends nothing.

Not covered here: provider-failure, disconnect and concurrency cases, which stay in the `*RecoveryIT` and `*ConcurrencyIT` files of their tickets.

## Broken-rule proof

2026-12-23, `ticket-56-launch-verify` at `9e25c9b8`, cluster 55433, run-owned role dropped afterwards. Temporary test-side mutation: the post-restart assertion `assertThat(deliveryRows()).as("the restart sent nothing").isZero()` (line 160) was changed to `.isEqualTo(1L)`. `.\mvnw.cmd -o verify "-Dit.test=LaunchRestartIT" "-Dtest=NONE" ...` failed as intended: `LaunchRestartIT.aRestartKeepsEveryStageAndEveryOrderFinishes:160 [the restart sent nothing] expected: 1L but was: 0L` (1 run, 1 failure). The file was restored with `git checkout`; `git diff` was empty.
