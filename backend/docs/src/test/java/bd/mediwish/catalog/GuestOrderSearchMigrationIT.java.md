# `GuestOrderSearchMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java)

Ticket 44 IT C9: changeset `044-guest-order-lookup` on an empty schema (the partial index `ix_orders_guest_mobile (mobile, placed_at, id) WHERE customer_user_id IS NULL` exists, a rerun is a no-op) and as an upgrade from 034 (every row of `orders`, `order_lines`, `outbox_events`, `users` and `order_status_changes` unchanged, and exactly one new index on the tables that existed before 044; later changesets add their own tables and indexes, which the count leaves out).

Ticket 32: rows are compared as `to_jsonb(r) - 'guest_email'`, since changeset 032 adds that null column after 044.

Ticket 37 (V4): `rows()` also drops `contents_revision`, which changeset 037 adds as 1.

Ticket 40 (IT-40-08): `rows()` also drops `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at`, which changeset 040 adds as null; `indexCount` leaves out `ix_orders_delivery_person`, which changeset 040 (run after 044) adds to `orders`.

Ticket 41: the upgrade snapshot reads `order_status_changes` without `note`, and the index count leaves out `ix_outbox_events_order`.

Ticket 39: the `orders` row comparison also removes `revision_number` (changeset 039 adds it as 1).

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent). The index count also excludes `uk_outbox_events_refund`, which changeset 035 adds.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.

Fix (2026-12-20): `indexCount` also leaves out `ix_users_closing`, which Tickets 46 and 47 add to the existing `users` table after 044, so the "only the one index is new" count again equals the baseline plus one.
