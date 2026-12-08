# `StaffOrderService.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderService.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderService.java)

Ticket 34 staff reads and the confirm transition over [`StaffOrderRepository`](StaffOrderRepository.java.md) and the application `Clock`.

- `queue(status, page)`: one `readOnly`, `REPEATABLE_READ` transaction; the count, then one page of `PAGE_SIZE = 20` with a `long` offset. At or past the count the page query is skipped and the answer is `items: []` with the real `totalItems`.
- `detail(orderId)`: one read-only transaction; the header (absent is `OrderNotFoundException`, and nothing else is read), then the lines and the status history.
- `confirm(orderId, version, actorId)`: one `READ_COMMITTED` transaction (D6). It locks the Order row (`FOR UPDATE OF o`) with the customer's email-presence flag: absent is `404`; a version other than the stored one, or an Order no longer `PLACED`, is `StaleUpdateException` (`409 STALE_UPDATE`, D7) with nothing written. Otherwise it sets `CONFIRMED` and `version + 1`, inserts one `order_status_changes` row (actor, the version after the change, the clock's instant truncated to microseconds, the MDC `requestId`) and, only when the customer has an email, one `ORDER_CONFIRMED` outbox row at the same instant; then it re-reads the detail. A competing confirm waits on the row lock and then sees the new version (`409`). Any failure rolls every write back.

Covered by `StaffOrderServiceTest` (U-B2) and `StaffOrderIT`.
