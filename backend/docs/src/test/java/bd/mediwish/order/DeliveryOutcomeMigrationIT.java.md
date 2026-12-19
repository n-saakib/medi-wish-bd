# `DeliveryOutcomeMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOutcomeMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOutcomeMigrationIT.java)

Ticket 41 IT-41-08 (tags `integration`, `migration`): the full changelog installs on an empty schema with `041-delivery-outcomes` applied once (Ticket 52 merge, 2026-12-10: `052-notification-follow-up` now follows it, so the check no longer requires 041 to be last; Ticket 42's `042-cod-collections` and then Ticket 38's `038-cancel-policy` follow 052), and a rerun is a no-op; an upgrade from `040-dispatch` over Orders in Placed, Confirmed, Cancelled, Ready and Out with status, assignment and outbox rows keeps every row, with `note` null. Constraint probes by name: `ck_orders_status` (the three new values; `SHIPPED` refused), `ck_orders_assignee` and `ck_orders_dispatch` for each new status, `ck_order_status_changes_transition` (exactly the ten pairs; Delivered/Returned→*, Failed→Delivered, Out→Returned, Ready→Delivered, Out/Failed→Cancelled refused), `ck_order_status_changes_note` (required exactly for Failed, never blank; 501 characters `22001`), `ck_outbox_events_type`, the partial `uk_outbox_events_order` (duplicates only for `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED`), `ix_outbox_events_order`, and the unchanged Ready/Out predicate of `ix_orders_delivery_person`.

Ticket 38: the upgrade snapshot also drops `order_status_changes.by_customer`, which changeset 038 adds as FALSE after the full update.

Ticket 39: the row snapshot compares each row as JSON without `revision_number` (changeset 039 adds it, and it runs after this changeset in a full migration), so the upgrade check still proves every existing row is unchanged.

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` (now after 038) adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent).

Ticket 43 (test-first): `ck_order_status_changes_transition` now accepts `OUT_FOR_DELIVERY` to `RETURNED` (moved from the refused to the accepted pairs); `OUT_FOR_DELIVERY` and `FAILED_DELIVERY` to `CANCELLED` stay refused.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
