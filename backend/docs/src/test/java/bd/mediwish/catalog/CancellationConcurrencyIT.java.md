# `CancellationConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationConcurrencyIT.java)

Ticket 38 IT-38-06 (tags `integration`, `concurrency`; rows h–k also `recovery`). Races are released by a barrier or pinned with a blocker connection and `ConcurrentDiscountIT.awaitBlocked`; never sleeps.

- **a** Cutoff narrowed first (settings row held): the cancel `409`; cancel first (advisory commit gate): the `PUT` waits on the cancel's `FOR SHARE` and commits after it.
- **b, c** Staff and customer cancel against pickup: barrier race and both forced orderings; cancel wins → pickup `404`, pickup wins → cancel `409` (the forced staff cancel carries the post-pickup version, so the Out status is its single cause).
- **d, e** Duplicate cancels (two sessions, two guest cookies, Moderator x Admin) and customer cancel against staff cancel, `ready` and Ticket 37 `reject`: one winner (the forced customer × staff pair asserts the customer, queued first, won); reassignment does not stale a customer cancel.
- **f** Demotion before a staff cancel `401`; a committed cancel survives a later demotion.
- **g** Two Admins change the cutoff at once: audit rows chain old→new.
- **h** Lost connection during the lock wait (own `TestApplication` through `DisconnectableTcpProxy`): `500`, nothing written, retry `200`.
- **i** Failing triggers on `order_status_changes`, `outbox_events`, `cancellation_cutoff_changes`: `500`, rolled back, retry succeeds; the Orders are placed before the trigger is installed, since placement itself writes those tables.
- **j** A replayed committed cancel `409`. **k** Status, reason, setting, audit and pending notices survive restarts; notices sent once.
