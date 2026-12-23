# `ManualReviewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewIT.java)

Ticket 37 (tags `integration`, `contract`; C1–C4, C6, C10, C12–C14, C18, D10), Orders placed over HTTP through `ManualReviewTestApi`, notification providers controlled and the worker run by hand:

- **Review queue (C1, C2).** Flagged, mixed, plain and one Confirmed Order of each kind: detail and the full queue read `PENDING` or `NOT_REQUIRED` with `reviews: []` and no `order_reviews` row. `?review=PENDING` lists the undecided flagged ones oldest first; Admin gets the Moderator's page; `review` together with `status` is `400` (the other query shapes are unit tests).
- **Later catalog changes (regression; C12, OQ7).** Switching `requireValidation` off and on again changes no placed Order: a pending one stays `PENDING` in the queue, a rejected one `REJECTED`, an approved one `APPROVED`; a plain one never becomes pending. The stored lines are equal before and after, and Orders placed after each edit follow the new flag.
- **Approve (C3).** `200` with `APPROVED`, version + 1 and one `reviews` entry (revision 1, the signed-in Moderator, null reason); money, outbox and status history unchanged; the Order leaves the Review queue.
- **Reject (C6).** A Placed guest Order (Admin, padded reason) and a Confirmed account Order (Moderator): one decision, one status row from the old status and one `ORDER_REJECTED` row at one instant, stripped reason, actor, money unchanged and the staff payment `NOT_COLLECTED`; the customer view reads `CANCELLED`.
- **Customer projections (C14, C18).** Account detail and guest `current` hold no reason, staff name or review key at any level; the staff answers to the rejections hold no password, email, guest password, verifier or binding hash.
- **Refusals (C4).** A plain, an approved or a rejected Order refuses approve, reject and (rejected) confirm with `409 STALE_UPDATE`, leaving detail and rows as they were; an unknown, malformed or upper-case id is one identical `404`.
- **Reason bounds (security; D10, D11).** 501 code units, a lone surrogate, invalid UTF-8 and an `actor` key are `400` with nothing written; 500 units with a non-BMP character and a reason with U+00A0, a line feed and U+202F are stored whole.
- **Rejection notice (`@cross-26-37`; C10, AC3).** The outbox row has no reason; the worker reads it at send time, so a reason changed in SQL is the one sent. Exact SMS, subject and email on the `ORDER_PLACED` channels: an account with email gets both, one without or with its email removed, and a guest with a checkout email, get SMS only. A rejected send leaves the delivery `FAILED`, the Order cancelled and the failure visible in the status read.

The role, route, body-shape, outbox-uniqueness and money-table checks of the former Ticket 37 security, notification and regression classes are in `RouteAccessIT`, the `StaffOrderRequestsTest` unit test, `OrderMigrationIT` and `RefundMigrationIT`.
