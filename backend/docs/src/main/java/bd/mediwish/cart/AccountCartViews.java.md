# `AccountCartViews.java`

Source: [`src/main/java/bd/mediwish/cart/AccountCartViews.java`](../../../../../../../src/main/java/bd/mediwish/cart/AccountCartViews.java)

The account cart response of plan section 4.2 and the stored merge outcome.

- `AccountCartResponse(cart, seenPrices, accountState, merge)`: `cart` is the unchanged Ticket 23 `PublicCartQuote` of the stored lines; `seenPrices` lists `SeenPrice(productId, price)` for lines with a seen price, in line order, as 2-decimal strings (`SeenPrice.of`); `accountState` is the owner's `AccountState` (`ACTIVE` or `CLOSURE_REQUESTED`; a closing account's cart is read-only); `merge` is `null` except on a merge. The application mapper writes the `null`.
- `MergeOutcome(mergeId, replayed, merged, capped, notMerged)` with `NotMergedView(productId, reason)`; ids are `UUID`s, so they are written in lower case.
- `applied(mergeId, CartMerge.Result)`: a first application (`replayed: false`).
- `outcomeJson(outcome)`: `{"merged":[...],"capped":[...],"notMerged":[{"productId":...,"reason":...}]}` for `cart_merges.outcome`; Product ids and reasons only, without the merge id.
- `replay(mergeId, json)`: the stored outcome answered again with `replayed: true`.

The `accountState` field was added on 2026-12-06 (a product decision) so a closing account learns its state from the first read. Verification: `AccountCartViewsTest` (U-B25), `AccountCartServiceTest` (U-B20, U-B22) and `AccountCartControllerTest` (U-B26).
