# `DispatchMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/DispatchMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/DispatchMigrationIT.java)

Ticket 40 IT-40-08 (tags `integration`, `migration`; K19, AC6) for changeset `040-dispatch`, with `ManualReviewMigrationIT`'s `migrate`, insert and `failure` patterns. 3 tests:

- **Empty schema.** The full changelog installs; `order_assignments` is empty; `ix_orders_delivery_person` and `uk_order_assignments_version` exist; both `order_assignments` user references are `ON DELETE SET NULL`; a rerun over a Ready Order with an assignment applies nothing and changes no row.
- **Upgrade.** Migrated up to `054-environment-identity` (asserted as the changeset just before 040; it was `037-manual-order-review` until `dev` brought Ticket 54, whose changeset precedes 040 in the changelog), account and guest Orders in `PLACED`, `CONFIRMED` and `CANCELLED` with lines, outbox and status rows are upgraded: every row unchanged, `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at` null, no assignment row.
- **Constraints by name.** `ck_orders_status` (unknown status), `ck_orders_assignee` (Ready without assignee), `ck_orders_dispatch` (Out without or with a partial or wrong snapshot, or a snapshot before Out), `ck_order_status_changes_transition` (the six allowed transitions pass; backwards and skipping ones fail), `uk_order_assignments_version`, `ck_order_assignments_version`, `uk_outbox_events_order` (one `ORDER_OUT_FOR_DELIVERY` per Order) and `ck_outbox_events_type`. Deleting a user keeps its assignment rows with null references.

`snapshot` compares every row without the three new `orders` columns, plus `order_assignments` once it exists. Synthetic data only.

Ticket 41: after `041-delivery-outcomes` a duplicate `ORDER_OUT_FOR_DELIVERY` is allowed and `ORDER_DELIVERED` is a type, so the once-per-Order probe uses a duplicate `ORDER_PLACED` and the type probe `ORDER_SHIPPED`; the snapshot reads `order_status_changes` without `note`.

Ticket 38: the snapshot also drops `order_status_changes.by_customer`, which changeset 038 adds as FALSE.

Ticket 39: the `orders` row snapshot also removes `revision_number` (changeset 039 adds it, and it runs after this changeset in a full migration).

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent).

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
