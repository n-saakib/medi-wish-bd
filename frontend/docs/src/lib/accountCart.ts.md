# `src/lib/accountCart.ts`

Source: [`src/lib/accountCart.ts`](../../../src/lib/accountCart.ts)

## Purpose and behavior

The account cart client (Ticket 24). Every call goes through the session's `authenticatedFetch` (Bearer token, one refresh and retry on `401`) with the 256 KiB public-catalog read bound, and answers `{cart, seenPrices, accountState, merge}`:

- `loadAccountCart(session)` — `GET /api/user/me/cart`;
- `putCartLine(session, id, quantity)` — `PUT /api/user/me/cart/lines/{id}` with `{"quantity":n}` (absolute, E6; the id is lower-cased);
- `deleteCartLine(session, id)` — `DELETE /api/user/me/cart/lines/{id}`;
- `mergeGuestCart(session, mergeId, lines)` — `POST /api/user/me/cart/merges` with `{mergeId, lines:[{productId, quantity}]}`; the guest tab's prices, names and Sale Units are never sent;
- `markCartPricesSeen(session)` — `PUT /api/user/me/cart/seen-prices` without a body.

`projectAccountCart(value)` returns `undefined` (read as `INVALID_RESPONSE`) unless the cart passes [`projectCartLines`](cartQuote.ts.md) (at most 50 unique lower-case lines, quantities 1–99, summary counts), each seen price is a money string for a Product in the cart and listed once, `accountState` is `ACTIVE` or `CLOSURE_REQUESTED`, and `merge` is present: `null`, or a valid merge id with `merged`, `capped` (a subset of merged) and `notMerged` (reason `UNAVAILABLE` or `CART_FULL`, never also merged). Errors keep the bounded `ApiError` codes (`CART_FULL`, `ACCOUNT_CLOSING`, `NOT_FOUND`, …). Exports the types `AccountCart`, `CartAccountState`, `SeenPrice`, `MergeOutcome` and `NotMergedReason`.

## Verification

[`accountCart.test.ts`](../../tests/accountCart.test.ts.md) (T24 U-F6–U-F9).
