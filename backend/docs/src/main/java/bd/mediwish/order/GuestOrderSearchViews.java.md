# `GuestOrderSearchViews.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderSearchViews.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderSearchViews.java)

Ticket 44 result records in contract key order (D7). `Page(items, page, size, totalItems)`; `Item(id, trackingNumber, placedAt, recipientName, mobile, status, total)` with `placedAt` as `Instant.toString()` and `total` through `OrderHistoryViews.money` (2 decimals). Built only from `orders`; it has no field for credentials, the placement identity, a customer or an address. The Order's contents come from the Ticket 34 detail `GET /api/staff/orders/{id}`.

Covered by `GuestOrderSearchViewsTest`.
