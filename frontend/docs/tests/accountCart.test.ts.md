# `tests/accountCart.test.ts`

Source: [`tests/accountCart.test.ts`](../../tests/accountCart.test.ts)

## Purpose

Node unit coverage for the [account cart client](../src/lib/accountCart.ts.md) (Ticket 24): T24 U-F6 each command's method, path and body through `authenticatedFetch` (the merge sends only ids and quantities); T24 U-F7 accepted answers (empty cart, an UNAVAILABLE line, `merge` null or full, `accountState` `ACTIVE` or `CLOSURE_REQUESTED`); T24 U-F8 rejected answers (duplicate or upper-case ids, 51 lines, bad or foreign seen prices, bad merge fields, a missing or unknown `accountState`, a missing `merge` key, an over-long total); T24 U-F9 a `409 CART_FULL` refusal keeps its code and status, and a malformed `200` is `INVALID_RESPONSE`.
