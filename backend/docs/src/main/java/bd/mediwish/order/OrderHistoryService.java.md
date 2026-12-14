# `OrderHistoryService.java`

Source: [`src/main/java/bd/mediwish/order/OrderHistoryService.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderHistoryService.java)

Ticket 33 reads of the signed-in User's own Orders. Each method is one `readOnly`, `REPEATABLE_READ` transaction, so the count and the page (or the Order and its lines) come from one snapshot.

- `page(userId, page)`: counts the owner's Orders, then reads one page of `PAGE_SIZE = 20`, newest first. The offset is computed as a `long` (page 999,999,999 is offset 19,999,999,980, past `int`). When the offset is at or past the count the page query is skipped and the answer is `items: []` with the real `totalItems` (`200`, not an error). Offset paging can repeat a row across pages while Orders are placed, but never skips an existing one (Orders are never deleted).
- `detail(userId, orderId)`: reads the Order only when `userId` owns it; absent for any reason (foreign, guest, unknown) is `OrderNotFoundException` and no lines are read; otherwise the lines of that Order are added.

The account state is not read: a `CLOSURE_REQUESTED` account reads exactly what an `ACTIVE` one does (OQ1); placement stays refused by Ticket 25. Covered by `OrderHistoryServiceTest` (U-B3) and the ITs.

Ticket 38: `detail` fills `cancellation` from `StoreSettingsService.cancellationCutoff()`. `cancel(userId, orderId)` runs in one `READ_COMMITTED` transaction: `lockOwned` (absent or not owned: `404`), then [`CustomerCancellation`](CustomerCancellation.java.md) (cutoff `FOR SHARE`, rule, writes; refusal `409`), then re-reads the detail with the cutoff it already read.

Ticket 35: the constructor takes `CustomerPayments`; `detail` attaches the customer `payment` after the lines (two more statements; a missing Order skips them).

Merge with Ticket 38 (2026-12-13): the constructor takes Ticket 38's settings and cancellation and Ticket 35's `CustomerPayments`; `complete` adds the lines, the `cancellation` option and then the `payment`, for `detail` and `cancel` alike.

Ticket 43 (D9): `complete` takes the repository's `Found` and calls `CancellationRules.option(status, cutoff, found.requested())`, so an Out or Failed Order with an open request shows `cancellation = "REQUESTED"` instead of `SUPPORT`; every other status ignores the flag. The request reason, note and actor are never part of the customer or guest view.
