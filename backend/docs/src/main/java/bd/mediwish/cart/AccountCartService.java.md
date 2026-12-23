# `AccountCartService.java`

Source: [`src/main/java/bd/mediwish/cart/AccountCartService.java`](../../../../../../../src/main/java/bd/mediwish/cart/AccountCartService.java)

The signed-in User's server cart (Ticket 24, plan sections 4.4 and 4.5, E7, E8). Package-private.

Every write runs in one `READ_COMMITTED` transaction and starts with `lock`: `UserRepository.findByIdForUpdate` (a missing User is `AuthenticationRequiredException`), then `accountState == ACTIVE` or `AccountClosingException` (`409 ACCOUNT_CLOSING`), before any cart, Product or price read. The lock serializes all cart writes of one User, so the 50-line check and the once-per-merge-id check are race-free. Timestamps are `clock.instant()` truncated to microseconds.

- `setQuantity(userId, productId, quantity)`: an existing line changes only its quantity, even when its Product is no longer listed. A new line needs a listed Product (`findWithCategoryByIdIn` + `active && sellingPrice != null`, else `CatalogNotFoundException`, `404`), fewer than 50 lines (else `CartFullException`, `409 CART_FULL`) and goes to `maxPosition + 1` with no seen price.
- `remove(userId, productId)`: deletes the line; 0 rows is fine.
- `merge(userId, mergeId, guest)`: a stored `cart_merges` row for `(userId, mergeId)` is answered as a replay and nothing else is read or written, whatever lines were sent. Otherwise it loads the account lines and the guest Products, runs `CartMerge.apply`, updates existing lines, inserts new lines after the last position, and stores the outcome JSON under the merge id, all in the one transaction. A merge of only unlisted lines is still recorded. A merge never records a seen price.
- `markPricesSeen(userId)`: sets each listed line's `seen_price` to its current price from `CurrentPrices.forProducts(listed)`; unlisted lines keep theirs. No body is read; client prices are never used.
- `read(userId, merge)`: its own `@Transactional(readOnly = true, isolation = REPEATABLE_READ)`; it first reads the owner with `UserRepository.findById` (no lock; a missing User is `AuthenticationRequiredException`), then the lines in position order are quoted through `PublicCartService.quote`, with the seen prices, the owner's `accountState` and the given merge outcome. No lock, so a closing account can still read, and the answer tells it that its cart is read-only (accepted 2026-12-06). The controller calls it after the write has committed (V3), never from inside a write.

Nothing is logged. Verification: `AccountCartServiceTest` (U-B15 to U-B24 and extras, 11 tests), `AccountCartIT`, `ConcurrentAccountCartIT`.
