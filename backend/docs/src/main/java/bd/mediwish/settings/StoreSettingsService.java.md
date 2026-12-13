# `StoreSettingsService.java`

Source: [`src/main/java/bd/mediwish/settings/StoreSettingsService.java`](../../../../../../../src/main/java/bd/mediwish/settings/StoreSettingsService.java)

Ticket 32 store-wide guest-password email option. `guestPasswordEmailEnabled()` reads in a read-only transaction (joining a caller's, as checkout's write transaction does). `setGuestPasswordEmail(actor, enabled)` locks the row and writes the value, the microsecond time and the Admin only when the value changes; the same value writes nothing. Last write wins; there is no version field. Not servlet-only: checkout uses it.

Ticket 38 cancellation cutoff (plan D6, D7, D20):

- `cancellationCutoff()`: the current [`Cutoff`](Cutoff.java.md) in a read-only transaction; the account and guest reads use it to fill `cancellation`.
- `cutoffForCancel()`: `@Transactional(propagation = MANDATORY)`, `SELECT … FOR SHARE`. Called only inside the cancel's transaction after the Order lock; outside a transaction it throws `IllegalTransactionStateException` instead of taking and releasing the lock at once.
- `cancellationCutoffSetting()`: the value and the newest `CUTOFF_CHANGES_LIMIT = 20` changes (`CutoffSetting(cutoff, changes)`, `CutoffChange(at, oldCutoff, newCutoff, actor)`; `actor` is the Admin's username or null after deletion).
- `setCancellationCutoff(cutoff, actor)`: one write transaction. Locks the row `FOR UPDATE`, then takes `now`, so concurrent changes are audited in commit order; a different value updates the column and inserts one `cancellation_cutoff_changes` row with the MDC `requestId`; the same value writes nothing and reads no clock. It never touches `updated_at`/`updated_by`, which belong to the guest email option. Last write wins. Changing the cutoff writes no Order row (D8).
