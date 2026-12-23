# `DeliveryOutcomeIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeIT.java)

Delivery outcomes over HTTP on real PostgreSQL with the notification worker driven by the test (tag `integration`; each method also carries `contract`, `regression` or `security`). 13 tests:

- **Delivered.** One status row and one `ORDER_DELIVERED` row; assignee, assignments and dispatched snapshot unchanged; no money row, total, collection or payment state; catalog and stock unchanged.
- **Failed.** A note of 501 UTF-16 units is `400` for the assignee and the staff command; a padded note of 500 units starting with an astral character is stored stripped and shown in staff history.
- **Retry walk.** One reviewed Order fails, is retried to the same person, fails again, is retried by an Admin to another person and delivered, checked at every step (status rows in order, version, one outbox row, snapshot, assignment). The staff Failed filter lists it until the retry; staff history follows the Order version, not the clock; the old assignee gets `404`; the approved revision, review rows and catalog stay.
- **Returned.** From Failed on a guest Order: one status and one `ORDER_RETURNED` row; no money, refund, collection or stock change, measured from Out for delivery, so over two failed attempts, the retry between them and the return.
- **Wrong status, terminal, stale.** Every command on a wrong status, on a Delivered, collected or Returned Order, or one version away is `409` with nothing written (pickup and a non-assignee are `404`); each accepted command adds one status row and one notice and its replay is `409`.
- **Customer views.** Account history and detail, guest tracking and staff guest search read Failed, Delivered and Returned with no note, markup or Delivery person; staff and the next assignee read the markup note literally.
- **Staff failed and retry target.** Only for an ineligible assignee, whose staff note becomes the next person's previous attempt; every ineligible or unknown retry target is `409`.
- **Same `404`.** Another Delivery person, staff, unknown and malformed ids answer identically.
- **Logs** hold no note, recipient, contents, Tracking Number or token.
- **Notices.** The exact texts per event on SMS and email (SMS only for a guest or an account without email), never the note or a refund word, never to a Delivery person; a rejected send keeps the outcome; a waiting notice counts in the backlog while both probes stay `UP`.

Commit failure and restart are in [`DeliveryOutcomeConcurrencyIT`](DeliveryOutcomeConcurrencyIT.java.md); route-level refusals, bodies, limit, media type and path shapes are in [`RouteAccessIT`](RouteAccessIT.java.md) and the request unit tests.
