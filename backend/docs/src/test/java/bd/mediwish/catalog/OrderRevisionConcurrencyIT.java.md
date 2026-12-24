# `OrderRevisionConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderRevisionConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderRevisionConcurrencyIT.java)

Ticket 39 IT-39-06 on real PostgreSQL (15 connections; tag `integration`, races `concurrency`, the last three `recovery`). Races never sleep and use no barrier: a blocker holds the Order row and both commands are queued behind it with `awaitBlocked`; the first wins and the loser is `409`.

- Two revisions at one version (Moderator, Admin): one record, version bump and notice.
- Against Approve and Reject, both orders: an approval never covers contents it did not see.
- Against pickup, both orders: an Out Order keeps the contents it left with.
- Against Confirm, Ready, reassignment and staff cancel, both orders; a cancel at the new version keeps the revision.
- Against customer and guest self-cancel: a revision first lets both succeed, and the Customer's detail of the Cancelled Order shows the revised lines; a cancel first refuses the revision.
- A connection lost during the lock wait writes nothing and the retry succeeds once. This is the only lost connection of the cancellation, cancellation request and revision tests.
- A failure at commit (deferred trigger on `orders`, then on `outbox_events`) writes nothing; the retry succeeds once.
- Two revisions of a pending flagged Order, the last request sent again `409`, one restart: records, original lines, staff and customer views, review state and Order row are kept, the replay is still refused and each waiting notice is sent once. This is also the restart of the revision chain.
