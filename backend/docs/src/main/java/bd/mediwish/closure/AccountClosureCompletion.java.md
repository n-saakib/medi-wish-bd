# `AccountClosureCompletion.java`

Source: [`src/main/java/bd/mediwish/closure/AccountClosureCompletion.java`](../../../../../../../src/main/java/bd/mediwish/closure/AccountClosureCompletion.java)

The one completion unit of Account Closure (Ticket 47), used by the request (`AccountClosureService`) and by the sweep (`ClosureSweep`). Package-private `@Service`; it depends on `user`, `order` (`OpenOrderWork`) and `auth` (`ClosedAccountCredentials`).

- **`complete(userId)`** (`@Transactional`): lock the `users` row (`findByIdForUpdate`, the first lock of every multi-row command, so it serialises completion against them) -> no row is `NOT_FOUND` -> `ClosureCompletionRules.decide`. The Order count runs only for a closing Customer (a probe with count `0` says whether it matters), so a closed, active or staff account reads no Order. For `COMPLETE` it calls `completeLocked` with the clock time and returns the outcome; every other outcome writes nothing, so a replay (`ALREADY_CLOSED`) changes nothing.
- **`completeLocked(user, now)`** (no transaction of its own: it joins the caller's, which already holds the locked row): the removal plan in this order: `ClosureDataRemoval.deleteFor` (address book and cart), `ClosedAccountCredentials.retire` (sessions, recovery codes, attempt counter, audit row), then `User.completeClosure(now truncated to microseconds, hadStaffRole)`. The `users` CHECKs (`ck_users_closed_profile`, `ck_users_closed_at`) make a half-closed row impossible, so a step that fails or misses a field fails the whole transaction: nothing is removed, the account stays `CLOSURE_REQUESTED` and the next sweep pass retries. Orders and their evidence are never touched.

Logs nothing; the failure line belongs to `ClosureSweep`. Covered by `AccountClosureCompletionTest` (step order, idempotence, failures) and the `AccountClosureCompletion*IT` classes.
