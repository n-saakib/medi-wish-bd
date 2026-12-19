# `CancellationMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/CancellationMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/CancellationMigrationIT.java)

Ticket 38 IT-38-08 (tags `integration`, `migration`): changeset `038-cancel-policy` applied once by id on an empty schema, rerun a no-op; upgrade from the preceding changeset (`052-notification-follow-up`, or `042-cod-collections` if Ticket 42 merges first) over Orders in all eight statuses, a Ticket 37 rejection, assignments, failed-attempt notes, outbox rows and a changed Ticket 32 setting keeps every row, sets the cutoff `READY_FOR_DELIVERY` and every `by_customer` FALSE. Constraint probes by name: `ck_store_settings_cancellation_cutoff`; `cancellation_cutoff_changes` NOT NULL columns, `_old`, `_new`, `_differ` and the actor FK `ON DELETE SET NULL`; `ck_order_status_changes_by_customer`; the replaced `ck_order_status_changes_note`; unchanged `ck_order_status_changes_transition` (no cancel after dispatch), `ck_orders_status`, `ck_orders_assignee`, `ck_orders_dispatch`; widened `ck_outbox_events_type` and `uk_outbox_events_order` (one `ORDER_CANCELLED` per Order).

Ticket 38 implementation fix (2026-12-13): the `ON DELETE SET NULL` probe deletes only the `users` row (its `user_roles` row cascades); deleting the role first tripped the deferred `user_role_required` trigger.

Ticket 39: the row snapshot compares each row as JSON without `revision_number` (changeset 039 adds it, and it runs after this changeset in a full migration), so the upgrade check still proves every existing row is unchanged.

Merge with Ticket 38 (2026-12-13): the `outbox_events` snapshot leaves out `refund_request_id`, which the later changeset `035-refund-requests` adds.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
