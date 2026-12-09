# `src/lib/deliveryOrders.ts`

Source: [`src/lib/deliveryOrders.ts`](../../../src/lib/deliveryOrders.ts)

## Purpose

Client and strict projections of the delivery person's API (Ticket 40 §4.4, D14–D16). Used by [`DeliveryOrderList`](../delivery/DeliveryOrderList.tsx.md).

## Interface

- `deliveryStatuses`: `['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']`, in tab order.
- `projectDeliveryOrder(body)`: exactly `id, trackingNumber, version, status, pickupAllowed, recipientName, mobile, addressLine, city, lines, cashToCollect`; a lower-case id; a delivery status; `pickupAllowed` never true once Out for delivery; the Order's delivery snapshot rules; 1–50 lines of exactly `{name, saleUnit, quantity}`; a 2-decimal amount. Anything else is undefined, so no price, review detail or account field can reach the page.
- `projectDeliveryOrderPage(body)`: exactly `{items, page, size, totalItems}` with at most `size` items.
- `loadDeliveryOrders(session, status, page)`: `GET /api/delivery/orders?status=…&page=…`; the page number, the item count against `totalItems` and every item's status must agree, else `INVALID_RESPONSE`. Bodies are bounded at 20 × 64 KiB.
- `pickUpDeliveryOrder(session, orderId, version)`: `POST …/{orderId}/pickup` with exactly `{"version": n}`; the answer must be that Order. Refusals keep only the bounded code (`404`, `409 STALE_UPDATE`). Never retried.

## Verification

[`tests/deliveryOrders.test.ts`](../../tests/deliveryOrders.test.ts.md) (Ticket 40 U-F1).
