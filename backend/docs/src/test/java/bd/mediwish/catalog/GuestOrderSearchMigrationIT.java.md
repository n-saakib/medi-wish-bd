# `GuestOrderSearchMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java)

Ticket 44 IT C9: changeset `044-guest-order-lookup` on an empty schema (the partial index `ix_orders_guest_mobile (mobile, placed_at, id) WHERE customer_user_id IS NULL` exists, a rerun is a no-op) and as an upgrade from 034 (every row of `orders`, `order_lines`, `outbox_events`, `users` and `order_status_changes` unchanged, exactly one new index).
