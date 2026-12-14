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

## Ticket 41

- `deliveryStatuses` is now `['OUT_FOR_DELIVERY', 'READY_FOR_DELIVERY']` (To deliver first, then Ready to pick up).
- Items gain `previousAttempt`: `null` or exactly `{at, note}` with an instant and a note [`noteProblem`](noteText.ts.md) accepts. `projectDeliveryOrder` still takes only Ready and Out items.
- `projectOutcomeAnswer(body, status, sentVersion)`: the answer to a command must be the item at exactly `DELIVERED` or `FAILED_DELIVERY`, version `sent + 1`, `pickupAllowed` false; a Failed answer needs a non-null `previousAttempt`.
- `recordDelivered(session, orderId, version)` posts exactly `{version}` to `…/delivered`; `recordFailedAttempt(session, orderId, version, note)` posts exactly `{version, note}` to `…/failed`. A wrong answer or another Order is `INVALID_RESPONSE`; refusals keep the bounded code (`400`, `404`, `409 STALE_UPDATE`). Never retried.

Verified by [`tests/deliveryOrders.test.ts`](../../tests/deliveryOrders.test.ts.md) (U-F3) and [`tests/deliveryOutcomeContract.test.ts`](../../tests/deliveryOutcomeContract.test.ts.md).

## Ticket 43

Plan section 4.3 (C14). `DeliveryOrder` gains `cancellationRequested`, the last key after `previousAttempt`: a boolean that is true only for an Out for delivery item whose Order has a request, so `projectDeliveryOrder`, the pickup answer and the outcome answers (which carry `false`) all require it and refuse a true flag on any other status. Verified by [`deliveryOrders.test.ts`](../../tests/deliveryOrders.test.ts.md) (U-F5).
