# `NotificationFailureViewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java)

Ticket 52 IT-52-01 (tags `integration`, `contract`; AC1, AC3; C1 to C8, C16): one projection per stored delivery state on `GET /api/staff/orders/{orderId}/customer-messages`, and membership of `?messages=FAILED`. Moderator and Admin bodies are byte-identical; reads change no table. 13 tests:

- **States (a to i).** Sent reads `SENT`, no reason, not listed; a queued event is one `PENDING` item with no channel at the event time; a held send and a retrying delivery read `PENDING` (no next-attempt time) and are not listed; retries used up, refused, an email removed after fan-out (no call) and a seeded local failure read `FAILED` with `RETRIES_USED`, `REFUSED`, `NO_CONTACT`, `NOT_SENT` and are listed; unknown results and an interrupted send read `UNCERTAIN` with no reason and are listed.
- **Order and edges (j to l).** Items sort by time, event time, SMS first; an unlabelled event type passes through as a queued item, never a `500`; an Order without events reads an empty list.
- **Paging (m).** A nested class on its own application and schema (the list is global, so absolute counts are asserted only there): 20 per page by `placed_at` desc then id desc.
