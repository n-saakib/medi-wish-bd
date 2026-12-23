# `CodCollectionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionIT.java)

Ticket 42 COD collections over HTTP on real PostgreSQL (tag `integration`; methods also `contract`, `regression` or `security`). 10 tests:

- **One record** on an approved guest Order: answer, row and entry; status, history, assignee, review rows, snapshot, totals, catalog, outbox and the staff queue item unchanged; no refund request or notice.
- **Repeats and replays** are `409` and never raise the collected total; void and record again keeps one active amount.
- **Void, then record again**: ten times the total opens one excess request; a stale, too long or never-collected void is refused; the void (padded 500-unit reason) withdraws the request; the new record opens a new one. No notice, outbox row, catalog or total change.
- **Every other status** is refused (Out for delivery, Returned and a Confirmed Order that was never dispatched and so has no pickup time; all eight are in `CodCollectionRulesTest`); Moderator and Admin read the same zero figures. No table for an obligation or a payment attempt exists in the schema.
- **Amounts as entered** at two decimals, a note required when they differ (the refusal does not echo the amount), the excess request above the total; `300` on `300.00` needs no note.
- **Time bounds** on a second delivery attempt, from the first pickup minute to now.
- **Check order**, with the unknown Order's record and void answering as the detail `404`.
- **Customer, guest and search views** never hold a collection, a note, a void reason or a staff name; markup is literal for staff.
- **Revised payable** (IT-39-04h) and **clean logs**.

The queue and statement counts are in [`CodCollectionQueueIT`](CodCollectionQueueIT.java.md), the restart case in [`DeliveryOutcomeConcurrencyIT`](DeliveryOutcomeConcurrencyIT.java.md), races and failures in [`CodCollectionConcurrencyIT`](CodCollectionConcurrencyIT.java.md). Route-level refusals and body shapes are in `RouteAccessIT` and `StaffOrderRequestsTest`.
