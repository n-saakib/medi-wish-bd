# `OrderRepository.java`

Source: [`src/main/java/bd/mediwish/order/OrderRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderRepository.java)

Native SQL over `orders`, `order_lines` and `outbox_events` through the `EntityManager` (Ticket 25); there are no Order entities, since nothing updates an Order yet.

- `Placement(fingerprint, OrderSummary)`: a stored placement as the replay path needs it. `findPlacementByAccount(userId, placementId)` and `findPlacementByGuest(bindingHash, placementId)` each read one row by its partial unique index.
- `NewOrder(...)`: everything one insert writes; `toString` is redacted.
- `insertOrder(order, trackingNumber)`: `INSERT ... ON CONFLICT DO NOTHING` without a conflict target, so a taken Tracking Number and a taken placement both return 0 rows. Nullable owner columns are bound with `CAST(:param AS uuid|varchar)` so PostgreSQL receives typed NULLs.
- `insertLines(orderId, lines)`: one multi-row `INSERT` with index-suffixed parameters (one statement for 1 to 50 lines, V6); nullable columns are cast the same way; the row count must equal the line count.
- `insertOutbox(id, orderId, createdAt)`: one `ORDER_PLACED` row.

Ticket 32: `insertOrder` also writes `guest_email` (`CAST(:guestEmail AS varchar)`, null for account Orders and guests without an email); `NewOrder` carries it as its last component.
## Ticket 27 online payment start

The insert writes `payment_method` from `NewOrder.paymentMethod` (was the constant `COD`); the placement lookup also reads `status` and `payment_method`, so a replay answers the stored values (D4).
