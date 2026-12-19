# `ManualReviewMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/ManualReviewMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/ManualReviewMigrationIT.java)

Ticket 37 IT-37-08 (tags `integration`, `migration`; C19, AC6) for changeset `037-manual-order-review`, with `OrderConfirmationMigrationIT`'s `migrate`, insert and `failure` patterns. 3 tests:

- **Empty schema.** The full changelog installs; `order_reviews` is empty with its two partial unique indexes and `uk_order_reviews_version`; the actor reference is `ON DELETE SET NULL`; a rerun applies nothing and changes no row.
- **Upgrade.** Migrated up to `032-guest-password-email` (asserted as the changeset just before 037 in changelog order), flagged and plain Orders, `PLACED` and `CONFIRMED` (with a status-change row), are upgraded: `orders` unchanged apart from `contents_revision = 1`; lines, status changes, outbox and users unchanged; no review row; flagged Orders derive `PENDING` with the gate closed and plain ones `NOT_REQUIRED` (`ReviewState.of` over SQL-read inputs, reachable in `bd.mediwish.order`).
- **Constraints by name.** `ck_order_reviews_decision`, `ck_order_reviews_reason` (approval with a reason; rejection with a blank or null reason), `ck_order_reviews_revision`, `ck_order_reviews_version`, the `VARCHAR(500)` reason length, `uk_order_reviews_version`, `uk_order_reviews_approval` (a second approval of one revision; a new revision may be approved), `uk_order_reviews_rejection`, the Order reference, `ck_orders_contents_revision`, `ck_orders_status` (`CANCELLED` allowed), `ck_order_status_changes_transition` (`CONFIRMED → PLACED` and `CANCELLED → CONFIRMED` fail; `PLACED|CONFIRMED → CANCELLED` pass) and `ck_outbox_events_type` (`ORDER_REJECTED` allowed once per Order, an unknown type refused). Deleting the actor keeps the review rows with a null actor.

Forward-fix only: the changeset is additive; the rollback is recorded on the changelog page.

Ticket 40 (IT-40-08): `snapshot` also drops `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at`, which changeset 040 adds as null.

Ticket 41: the upgrade snapshot reads `order_status_changes` without `note`.

Ticket 38: `ORDER_CANCELLED` becomes a valid type in changeset 038, so the unknown-type probe uses `ORDER_SHIPPED`; the upgrade snapshot also drops `order_status_changes.by_customer`.

Ticket 39: the `orders` row snapshot also removes `revision_number` (changeset 039 adds it, and it runs after this changeset in a full migration).

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent).

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
