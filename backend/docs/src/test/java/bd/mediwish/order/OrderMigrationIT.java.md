# `OrderMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/OrderMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderMigrationIT.java)

Ticket 25 IT-9 for changeset `025-orders`: the complete changelog installs on an empty schema and a rerun is a no-op; an upgrade from the changeset just before `025-orders` keeps every existing `users` and `saved_addresses` fixture row; every CHECK, unique index, primary key and the `outbox_events_order_id_fkey` foreign key refuses its invalid shape. 3 tests.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
