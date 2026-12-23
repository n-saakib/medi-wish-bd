# `CancellationRequestConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRequestConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRequestConcurrencyIT.java)

Ticket 43 IT-43-06 (tag `integration`; races `concurrency`, the last two `recovery`; 15 connections). Races never sleep and use no barrier: a blocker holds the Order row on its own JDBC connection and both commands are queued behind it with `awaitBlocked`, so both orderings are forced. Exactly one winner per race, the loser `409 STALE_UPDATE`.

- Two requests or two notes at one version: one row and one version bump.
- A request against the assignee's Delivered; against a failed attempt by the assignee and by staff for an ineligible assignee (never Returned); and against retry or Returned on a Failed Order.
- Staff Returned against the assignee's Delivered on a requested Order: one terminal outcome and one notice.
- A note against Delivered and Returned: a note queued after the outcome is `409`.
- A failure at commit (a deferred trigger on `orders` for request, note and Returned from Out, and in turn on `cancellation_requests` for a request, `cancellation_request_notes` for a note and `outbox_events` for Returned from Out) writes nothing, names no note, contact or Tracking Number, and the retry succeeds once.
- One restart with three requested Orders (returned, delivered, still open): rows, versions, views and waiting notices are kept and each notice is sent once.

The lost connection of this area is `OrderRevisionConcurrencyIT`'s.
