# `DeliveryOutcomeMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOutcomeMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOutcomeMigrationIT.java)

Ticket 41 IT-41-08 (tags `integration`, `migration`): the full changelog installs on an empty schema ending with `041-delivery-outcomes`, and a rerun is a no-op; an upgrade from `040-dispatch` over Orders in Placed, Confirmed, Cancelled, Ready and Out with status, assignment and outbox rows keeps every row, with `note` null. Constraint probes by name: `ck_orders_status` (the three new values; `SHIPPED` refused), `ck_orders_assignee` and `ck_orders_dispatch` for each new status, `ck_order_status_changes_transition` (exactly the ten pairs; Delivered/Returned→*, Failed→Delivered, Out→Returned, Ready→Delivered, Out/Failed→Cancelled refused), `ck_order_status_changes_note` (required exactly for Failed, never blank; 501 characters `22001`), `ck_outbox_events_type`, the partial `uk_outbox_events_order` (duplicates only for `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED`), `ix_outbox_events_order`, and the unchanged Ready/Out predicate of `ix_orders_delivery_person`.

Ticket 42: `042-cod-collections` now runs after `041-delivery-outcomes`, so the empty-schema test checks that 041 ran once instead of being the last changeset (as `DispatchMigrationIT` did for 041).
