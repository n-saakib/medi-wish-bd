# `RevisionSql.java`

Source: [`src/main/java/bd/mediwish/order/RevisionSql.java`](../../../../../../../src/main/java/bd/mediwish/order/RevisionSql.java)

Ticket 39 SQL fragments shared by the Order readers so each reads current figures the same way. The latest revision of an Order is the `order_revisions` row whose number equals `orders.revision_number`; an Order never revised has none.

- `REVISION_JOIN`: `LEFT JOIN order_revisions rev ON rev.order_id = o.id AND rev.revision_number = o.revision_number` (alias `o` for `orders`).
- `ITEMS`, `SAVING`, `PAYABLE`: the current items, saving and total, `COALESCE(rev.x, o.x)`; `PAYABLE` is `COALESCE(rev.total, o.original_total)`.
- `LINE_JOIN`, `QUANTITY`, `LINE_TOTAL`: joins `orders o` and the latest `order_revision_lines` row (`revl`) to an `order_lines ol` alias and reads the current quantity and line total, `COALESCE(revl.x, ol.x)`.

The aliases `rev`, `revl` and `ol` do not clash with the `r` and `l` used by the review sub-selects. Used by [`StaffOrderRepository`](StaffOrderRepository.java.md), [`OrderHistoryRepository`](OrderHistoryRepository.java.md), [`GuestOrderSearchRepository`](GuestOrderSearchRepository.java.md) and [`DeliveryOrderRepository`](DeliveryOrderRepository.java.md); [`NotificationRepository`](../notification/NotificationRepository.java.md) writes its own join.
