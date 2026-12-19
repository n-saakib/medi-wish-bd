# `NotificationFailureMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java)

Ticket 52 IT-52-08 (tags `integration`, `migration`; AC6; C16) for changeset `052-notification-follow-up`, appended after `041-delivery-outcomes` (amended 2026-12-10 after Ticket 41). 4 tests:

- an empty install adds the nullable `followed_up_at` and `followed_up_by` (a `users` reference, `ON DELETE SET NULL`) and the check `ck_notification_deliveries_follow_up`, with no new index on `notification_deliveries` or `outbox_events` (the set equals `041`'s, including the partial `uk_outbox_events_order` and `ix_outbox_events_order`); a rerun is a no-op;
- the check refuses a who without a when; a when alone and both together are allowed;
- an upgrade from `041-delivery-outcomes` keeps every delivery row with both new columns null; an Order seeded at `041` with two `ORDER_OUT_FOR_DELIVERY` and one `ORDER_DELIVERY_FAILED` event reads occurrences 1, 2 and 1 on the upgraded application and is listed;
- deleting the user who followed up keeps the time, shows `by` as null and keeps the Order delisted.

Ticket 39: the Order-side row snapshot compares each row as JSON without `orders.revision_number` (changeset 039, 1 after the upgrade), so the upgrade check still proves every existing row is unchanged.

Ticket 39: the Order-side row snapshot compares each row as JSON without `orders.revision_number`, and the "no new index" check leaves `uk_outbox_events_order` out of the comparison and asserts instead that it now excludes `ORDER_REVISED` (changeset 039 recreates it).

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent). The "no new index" check compares the indexes outside the `uk_outbox_events_` pair, then pins the latest definitions: `uk_outbox_events_order` on `(order_id, event_type)` excluding the five per-step and refund types, and `uk_outbox_events_refund` on `(refund_request_id, event_type)` where `refund_request_id IS NOT NULL`.

Ticket 36 W20: the rebuilt `uk_outbox_events_order` predicate must also exclude `REFUND_COMPLETED` (changeset 036).

Merge of Ticket 39 into Ticket 36 (2026-12-14): the latest `uk_outbox_events_order` predicate (rebuilt last by 036, after 039) must exclude both `ORDER_REVISED` and `REFUND_COMPLETED`.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
