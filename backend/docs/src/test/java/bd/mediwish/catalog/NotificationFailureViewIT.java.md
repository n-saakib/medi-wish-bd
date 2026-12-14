# `NotificationFailureViewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java)

Ticket 52 IT-52-01 (tags `integration`, `contract`; AC1, AC3; C1 to C8, C16): one projection per stored delivery state on `GET /api/staff/orders/{orderId}/customer-messages`, and membership of `?messages=FAILED`. Moderator and Admin bodies are byte-identical; reads change no table. 15 tests:

- **States (a to i).** Sent reads `SENT`, no reason, not listed; a queued event is one `PENDING` item with no channel at the event time; a held send and a retrying delivery read `PENDING` (no next-attempt time) and are not listed; retries used up, refused, an email removed after fan-out (no call) and a seeded local failure read `FAILED` with `RETRIES_USED`, `REFUSED`, `NO_CONTACT`, `NOT_SENT` and are listed; unknown results and an interrupted send read `UNCERTAIN` with no reason and are listed.
- **Order and edges (j to l).** Items sort by time, event time, SMS first, all with occurrence 1; an unlabelled event type (the type check widened beyond the seven types and restored) passes through as a queued item, never a `500`; an Order without events reads an empty list.
- **Repeated events (p, amended 2026-12-10 after Ticket 41).** Order R (a failed attempt and a retry): a queued `ORDER_OUT_FOR_DELIVERY` occurrence 2 reads as one channel-less item before the pass; after it nine items carry occurrences, the refused #2 is listed; a further failed attempt adds `ORDER_DELIVERY_FAILED` #2 without renumbering; equal `updatedAt` sorts by event time; an email removed and restored between attempts leaves `EMAIL` occurrences 1 and 3 beside `SMS` 1, 2, 3 (events are counted, not deliveries).
- **Ticket 41 types (q).** `ORDER_DELIVERED`, `ORDER_RETURNED` and a retried `ORDER_DELIVERY_FAILED` read `FAILED`/`UNCERTAIN` with their reasons and list the Order; a guest Order has SMS only.
- **Paging (m).** A nested class on its own application and schema (the list is global, so absolute counts are asserted only there): 20 per page by `placed_at` desc then id desc.

Ticket 38: the `ck_outbox_events_type` list that row k restores includes `ORDER_CANCELLED` (changeset 038), so later tests on the shared schema keep the production rule.

Ticket 39 (tests first): the event type list in the check-constraint probe gains `ORDER_REVISED`.

Ticket 35 (W21): the restored `ck_outbox_events_type` lists the latest eleven event types, built from [`NotificationEventTypes`](../notification/NotificationEventTypes.java.md).

Ticket 36 W20: the comment on the latest `ck_outbox_events_type` list names changeset 036; the list still comes from every `NotificationEventType`, so it holds `REFUND_COMPLETED`. The `hasSize(11)` there counts one Order's message statuses, not event types, and is unchanged.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the latest-list comment names 035, 039 and 036; the list still comes from every `NotificationEventType` (thirteen).
