# `NotificationWorker.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationWorker.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationWorker.java)

The durable delivery loop. `runOnce(now)` truncates `now` to microseconds, then runs isolated steps:

1. **Recover:** expired `SENDING` leases become `PENDING/INTERRUPTED` at `now + backoff` (or terminal at max attempts), so they are resent only by a later pass.
2. **Fan out:** for up to `batch-size` new events, one `PENDING` row per `ChannelRule` channel, each with a new id and `DedupeKeys` key, in one transaction (a failure rolls back and the next pass retries).
3. **Claim and deliver**, up to `batch-size` times, stopping early once the real time since the pass started exceeds `lease - provider-timeout` (a `LongSupplier` ticker; `System::nanoTime` in production): claim one row in its own short transaction; read the facts read-only; check the budget again, and if it is now exceeded send nothing and leave the row `SENDING` for lease recovery; render and send **outside any transaction**; record the result through the attempt fence in a new transaction.

Outcomes: a missing email is `NO_RECIPIENT` without a send; a missing fact or render failure is `LOCAL_FAILURE`; a gateway exception or `null` is `PROVIDER_UNKNOWN`. A `DataAccessException`/`TransactionException` on the facts read records nothing: the row stays `SENDING` and lease recovery retries it. Any other runtime failure of the facts read also records nothing and logs `step=deliver`; the next claim goes on. A late record (0 rows) is ignored.

A failing step logs only `notification.worker.failed step=<recover|fan-out|claim|facts|deliver|record> error=<exception class>` and the pass continues; no Tracking Number, recipient or text is logged. `poll()` is `@Scheduled(fixedDelayString = "${app.notifications.poll-interval}")` and calls `runOnce(clock.instant())` only when `worker-enabled`. Overlapping workers in one or more processes claim disjoint rows. Unit test: [`NotificationWorkerTest`](../../../../../test/java/bd/mediwish/notification/NotificationWorkerTest.java.md).

## Ticket 53 health signals

`runOnce(now)` reports every pass to [`NotificationSignals`](NotificationSignals.java.md) in a `finally` block (`passCompleted(now)`), so the heartbeat advances even when a step fails; a failing step also increments `mediwish.notifications.worker.failures{step}`. The log line is unchanged. A disabled worker never runs a pass, so its heartbeat stays empty.
