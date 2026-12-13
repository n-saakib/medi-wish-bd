# `NotificationFailureMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java)

Ticket 52 IT-52-08 (tags `integration`, `migration`; AC6; C16) for changeset `052-notification-follow-up`, appended after `041-delivery-outcomes` (amended 2026-12-10 after Ticket 41). 4 tests:

- an empty install adds the nullable `followed_up_at` and `followed_up_by` (a `users` reference, `ON DELETE SET NULL`) and the check `ck_notification_deliveries_follow_up`, with no new index on `notification_deliveries` or `outbox_events` (the set equals `041`'s, including the partial `uk_outbox_events_order` and `ix_outbox_events_order`); a rerun is a no-op;
- the check refuses a who without a when; a when alone and both together are allowed;
- an upgrade from `041-delivery-outcomes` keeps every delivery row with both new columns null; an Order seeded at `041` with two `ORDER_OUT_FOR_DELIVERY` and one `ORDER_DELIVERY_FAILED` event reads occurrences 1, 2 and 1 on the upgraded application and is listed;
- deleting the user who followed up keeps the time, shows `by` as null and keeps the Order delisted.

Ticket 39: the Order-side row snapshot compares each row as JSON without `orders.revision_number` (changeset 039, 1 after the upgrade), so the upgrade check still proves every existing row is unchanged.

Ticket 39: the Order-side row snapshot compares each row as JSON without `orders.revision_number`, and the "no new index" check leaves `uk_outbox_events_order` out of the comparison and asserts instead that it now excludes `ORDER_REVISED` (changeset 039 recreates it).
