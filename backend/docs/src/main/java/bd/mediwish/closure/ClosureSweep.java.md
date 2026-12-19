# `ClosureSweep.java`

Source: [`src/main/java/bd/mediwish/closure/ClosureSweep.java`](../../../../../../../src/main/java/bd/mediwish/closure/ClosureSweep.java)

The scheduled completion of Account Closure (Ticket 47, D12). Public servlet-only `@Component`, so integration tests fetch it and call `runOnce()`.

- **`poll()`**: `@Scheduled(fixedDelayString = "${app.closure.sweep-interval}")` with no initial delay, so the first pass at start-up is the one-time catch-up for accounts already `CLOSURE_REQUESTED`. It does nothing when `app.closure.sweep-enabled` is false (the integration tests set it false and call `runOnce()` themselves).
- **`runOnce()`** (public, not transactional): pages through every `CLOSURE_REQUESTED` account by keyset (`UserRepository.findClosingIdsAfter`, ids after the last seen starting at the nil UUID, in id order, 100 per page; a package-private constructor lets the unit test use a small page) until a short page. Each id is completed through `AccountClosureCompletion.complete` (through the Spring proxy, so each account has its own short transaction and no connection is held between accounts). It returns `Pass(completed, waiting, skipped, failed)`.
- **Failures:** any runtime exception from one account is caught, counted and logged as the fixed line `closure.sweep.failed error=<exception class>` (no user id, contact, token or message); that account's transaction rolled back, it stays `CLOSURE_REQUESTED` and the next pass retries it. A pass never stops on a failure.

The scheduler pool is 4 threads (notification worker, monitor, sweep and, since Ticket 49, the Most Sold job). No health signal covers the sweep: a dead or disabled sweep shows only as the log line and as accounts staying `CLOSURE_REQUESTED` (deferred to a Ticket 53 follow-up). Covered by `ClosureSweepTest`, `AccountClosureCompletionSweepIT` and the `AccountClosureCompletion*IT` classes.
