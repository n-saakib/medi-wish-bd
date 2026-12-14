# `OrderRevisionConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderRevisionConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderRevisionConcurrencyIT.java)

Ticket 39 IT-39-06 (tags `integration`, `concurrency`, `recovery`; 15 connections). Races never sleep: a blocker holds the Order row `FOR UPDATE` on a separate JDBC connection, the first command starts, `awaitBlocked(db, pid, 1)`, the second starts, `awaitBlocked(db, pid, 2)`, release; the first wins and the loser is `409`.

- a two staff revise at one version (Moderator and Moderator, Moderator and Admin) plus a barrier race: one `200`, one `409`, one record, one version bump, one notice.
- b revision x approve (revision first: the old-version approve is `409` and the Order stays pending; approve first: the revision is `409`, then accepted at the new version and pending again with the approval on the contents it saw) and x reject, both orderings.
- c revision x pickup on a Ready approved Order (revision first: pickup `409`; pickup first: revision `409`, the Order is Out with the pre-revision contents).
- d revision x staff cancel, each ordering once; a cancel at the new version keeps the revision. e revision x customer and guest self-cancel (no version: revision first, both succeed; cancel first, the revision is `409`).
- f revision x confirm, ready and reassignment, each both ways.
- g a lost connection during the lock wait (`DisconnectableTcpProxy`) writes nothing and the retry succeeds once; h a failing trigger on `order_revisions`, `order_revision_lines`, `outbox_events` and an update trigger on `orders` roll everything back; i on a pending flagged Order a replayed committed revision is refused, and a restart after each of two revisions keeps the records, staff entries, `PENDING` review, contents revision and pending notices.
