# `DeliveryOrderRepository.java`

Source: [`src/main/java/bd/mediwish/order/DeliveryOrderRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/DeliveryOrderRepository.java)

Ticket 40 native SQL for the delivery list and the pickup answer, in the caller's transaction.

- Reads only `orders` (id, tracking number, version, status, recipient fields, `original_total`), `order_lines` (name, sale unit, quantity) and the review inputs (`require_validation` and `order_reviews` decisions, the same three `EXISTS` flags as the staff queue) to derive `pickupAllowed`. Never the customer's id or profile, prices per line, generic names or review reasons.
- `count(person, status)` and `page(person, status, offset, limit)`: the caller's own Orders in one status, `ORDER BY placed_at ASC, id ASC` (D15), served by `ix_orders_delivery_person`.
- `item(orderId)`: one Order as a delivery item, used after pickup (the service has already checked visibility).
- A page's lines are one `IN (:ids)` statement grouped in Java, so the statement count does not grow with the number of items (`DeliveryOrderViewIT#twentyPerPageOldestFirst`).

Ticket 41 (D13, OD9): the list statement adds `previousAttempt` per item with a `LEFT JOIN LATERAL` on the item's latest `order_status_changes` row with `to_status = 'FAILED_DELIVERY'` (time and note), so the page stays one statement whatever its size (IT-41-07). The list filter stays Ready/Out (OD8).

Ticket 39: `cashToCollect` is the current payable (`COALESCE(rev.total, original_total)` through `RevisionSql`), and `LINES` lists the current lines with quantity above zero (a removed line is not delivered). The review sub-selects keep their own `l`/`r` aliases; the keys and statement count are unchanged.

Ticket 43 (D11): `COLUMNS` gains `cancellationRequested`, true only when the Order is `OUT_FOR_DELIVERY` and has a request (an `EXISTS` on `cancellation_requests`, no extra statement); the header builder passes it to `DeliveryOrderViews.Header`. The assignee's Delivered and failed statements are unchanged.
