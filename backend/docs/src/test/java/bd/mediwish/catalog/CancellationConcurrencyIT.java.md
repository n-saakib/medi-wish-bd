# `CancellationConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationConcurrencyIT.java)

Ticket 38 IT-38-06 (tags `integration`, `concurrency`; the commit failure and the restart also `recovery`). Every race is queued behind a blocker connection with `ConcurrentDiscountIT.awaitBlocked`; never sleeps.

- **Cutoff.** Narrowed first (settings row held): the cancel `409`; cancel first (advisory commit gate): the `PUT` waits on the cancel's `FOR SHARE` and commits after it.
- **Against pickup.** Staff and customer cancel, each queued first and second: cancel wins, pickup `404`; pickup wins, cancel `409`.
- **Duplicates and other commands.** Two sessions, two guest cookies, two staff; customer cancel against staff cancel, `ready` and Ticket 37 `reject` in both orders; reassignment does not stale a customer cancel.
- **Cutoff writers.** Two Admins' changes chain old to new.
- **Commit failure.** Deferred triggers on `orders` and `outbox_events` (customer and staff cancel) and on `cancellation_cutoff_changes`: `500`, nothing written, the same call then succeeds once.
- **Restart.** Account, guest and staff cancellations, the setting, the audit and the pending notices survive one restart; each notice is sent once.
