# `OrderConfirmationMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/OrderConfirmationMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderConfirmationMigrationIT.java)

Ticket 34 IT-34-05 (tags `integration`, `migration`) for changeset `034-order-confirmation`. 3 tests:

- the full changelog installs on an empty schema (the index is `(status, placed_at, id)`, the actor reference is `ON DELETE SET NULL`) and a rerun is a no-op;
- an upgrade from immediately before `034` with a guest and an account Order, their lines and outbox rows keeps every row (Orders compared without `version`) and sets every `version` to 0;
- the constraints hold: `ck_orders_status`, `ck_orders_version`, the transition and version CHECKs of `order_status_changes`, `uk_order_status_changes_version`, both foreign keys, `uk_outbox_events_order` for `ORDER_CONFIRMED` and `ck_outbox_events_type`; deleting the actor keeps the audit row with a null actor.

Ticket 32: `snapshot` also subtracts `orders.guest_email`, which changeset 032 adds as null.

Ticket 37 (V4): the snapshot also drops `contents_revision`, which changeset 037 adds as 1.

Ticket 40 (IT-40-08): the snapshot also drops `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at`, which changeset 040 adds as null.

Ticket 39: the `orders` row snapshot also removes `revision_number` (changeset 039 adds it, and it runs after this changeset in a full migration).

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent).
