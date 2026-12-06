# `CartMerge.java`

Source: [`src/main/java/bd/mediwish/cart/CartMerge.java`](../../../../../../../src/main/java/bd/mediwish/cart/CartMerge.java)

The pure guest-into-account merge rules of Ticket 24 (plan section 4.4, P1, P2, P5). No Spring and no persistence.

`apply(account, guest, listed)` takes the account lines in stored order (`Held(productId, quantity)`), the guest lines in request order (`PublicCartRequests.Line`) and the set of listed guest Product ids. For each guest line, in order:

1. Not listed: `NotMerged(id, UNAVAILABLE)`; an account line for the same Product is left unchanged.
2. Already in the cart: quantity `min(99, account + guest)`, `merged`, and also `capped` when the sum passes 99.
3. Otherwise, while the cart has fewer than 50 lines: appended with the guest quantity, `merged`.
4. Otherwise: `NotMerged(id, CART_FULL)`.

`Result(lines, merged, capped, notMerged)`: the account lines in their order followed by the appended guest lines; every guest line is in exactly one of `merged` and `notMerged`, and `capped` is a subset of `merged`. An unlisted Product never takes a slot. `MAX_LINES` and `MAX_QUANTITY` reuse the guest quote limits (50 and 99).

Verification: `CartMergeTest` (U-B1 to U-B12, including a seeded 2,000-cart property test).
