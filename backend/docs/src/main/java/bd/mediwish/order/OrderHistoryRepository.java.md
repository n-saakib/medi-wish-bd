# `OrderHistoryRepository.java`

Source: [`src/main/java/bd/mediwish/order/OrderHistoryRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderHistoryRepository.java)

Ticket 33 native SQL over `orders` and `order_lines` through the `EntityManager`, in the caller's transaction (Hibernate statistics count the statements). It is separate from the placement `OrderRepository`, which it does not change.

| Method | SQL |
| --- | --- |
| `count(userId)` | `count(*)` where `customer_user_id = :userId` |
| `page(userId, offset, limit)` | `id, tracking_number, status, placed_at, original_total` of the owner, `ORDER BY placed_at DESC, id DESC LIMIT … OFFSET …` (offset bound as `long`) |
| `find(userId, orderId)` | the Order's snapshot columns `WHERE id = :id AND customer_user_id = :userId`: ownership is in the same statement, so foreign, guest and unknown ids take one path |
| `lines(orderId)` | `name, sale_unit, quantity, unit_price, line_total` in `line_number` order; called only for an Order `find` returned |

Guest Orders have `customer_user_id IS NULL` (`ck_orders_actor`), so no owner predicate can match them. Only snapshot columns are read and no other table is joined, so later catalog, Discount, address or profile changes cannot alter an answer; internal columns (placement id, fingerprint, guest columns, owner, pricing date, item references, Discount details, selling price, MRP, unit saving, validation flag, generic name) never leave the server. `status` and `payment_method` come from their columns. The timestamp conversion is a private copy of `OrderRepository.instant`. The owner filter uses `uk_orders_account_placement` (V2, `OrderHistoryPerformanceIT`); no index was added.

## Ticket 30 guest reads

`find` and `guestDetail` share the snapshot column list (`DETAIL_COLUMNS`) and one row mapping. `guestCredential(trackingNumber)` reads `id, guest_password_verifier, guest_credential_version` `WHERE tracking_number = :trackingNumber AND customer_user_id IS NULL` (an account Order never matches; `uk_orders_tracking` serves it). `guestDetail(id, version)` reads the snapshot `WHERE id = :id AND customer_user_id IS NULL AND guest_credential_version = :version`, so a changed version reads nothing. `lines(orderId)` is reused unchanged.

Ticket 38: `lockOwned(orderId, userId)` and `lockGuest(orderId, credentialVersion)` lock the Order `FOR UPDATE` with the same owner or grant predicates as the reads and return its status and version, or empty (the caller answers `404` or `401`, so nothing reveals another Order).

Ticket 39: `PAGE`, `DETAIL`, `GUEST_DETAIL` and `LINES` read current figures through `RevisionSql` (the latest `order_revisions` row and its `order_revision_lines`): the page and summary `total` is the current payable, the summary also carries `originalTotal`, and each line carries its current `quantity` and `line_total` beside `originalQuantity`. No note, actor or revision number is selected. The lock statements and statement counts are unchanged.

Ticket 35: `detail` builds the view with `CustomerPayment.NONE`; the service attaches the real payment.

Ticket 43 (D9): `DETAIL_COLUMNS` gains an `EXISTS` on `cancellation_requests`, and `find` and `guestDetail` return `Optional<Found>`, a package-private `Found(order, requested)`, so the services can offer `REQUESTED` without a second statement.
