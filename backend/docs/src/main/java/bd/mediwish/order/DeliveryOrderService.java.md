# `DeliveryOrderService.java`

Source: [`src/main/java/bd/mediwish/order/DeliveryOrderService.java`](../../../../../../../src/main/java/bd/mediwish/order/DeliveryOrderService.java)

Ticket 40 delivery-person reads and pickup (plan D5, D7, D12, D23) over [`DeliveryOrderRepository`](DeliveryOrderRepository.java.md), [`StaffOrderRepository`](StaffOrderRepository.java.md), `UserRepository` and the application `Clock`.

- `page(actorId, status, page)`: one read-only `REPEATABLE_READ` transaction. The caller is read with `findById` (no lock); if not eligible (`DispatchRules.eligible`, read per request, so a promoted or closure-requested User sees nothing) the answer is an empty page with `totalItems: 0` and no Order query. Otherwise the count, then a page of `PAGE_SIZE = 20` at a `long` offset; past the end the page query is skipped and the real total is returned.
- `pickup(orderId, version, actorId)`: one `READ_COMMITTED` transaction. Lock order is `orders` then `users`: `lockForReview` (absent `404`), then `findByIdForShare(actor)` (the `users` row `FOR SHARE`, roles in a later statement), then the review state for the locked `contents_revision`. `DispatchRules.pickup` decides: `NOT_FOUND` → `OrderNotFoundException`, `STALE` → `StaleUpdateException`, nothing written. On `OK` it writes `OUT_FOR_DELIVERY` with the dispatched snapshot, one status change (actor = the assignee, MDC `requestId`) and one `ORDER_OUT_FOR_DELIVERY` outbox row, all at one microsecond-truncated instant, then re-reads the item. Any failure rolls everything back.

A demotion or closure racing a pickup waits on the shared `users` lock (or the pickup waits on it), so an ineligible caller never dispatches. Covered by `DeliveryOrderServiceTest` and the `Dispatch*IT` classes.
