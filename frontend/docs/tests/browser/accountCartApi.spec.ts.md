# `tests/browser/accountCartApi.spec.ts`

Source: [`../../../tests/browser/accountCartApi.spec.ts`](../../../tests/browser/accountCartApi.spec.ts)

Ticket 24 E2E-24-09: the `/api/user/me/cart` contract through the real jar and PostgreSQL (plan sections 4.1 to 4.5). Row locks, statement counts, concurrent merges and log contents are proven in the backend ITs.

- **401** (`@security`): all five routes answer `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer` to no token, a garbage Bearer token and Basic credentials; authentication comes before validation; nothing is written.
- **Shape** (`@cross-23-24`): a new account has an empty cart; a response is exactly `cart`, `seenPrices`, `accountState`, `merge`; `cart` equals the guest quote of the same lines; ids are lower case; lines keep insertion order; no staff or stored field appears. `PUT` is absolute and idempotent (1 and 99 accepted). Seen prices are computed by the server, kept until acknowledged, and never taken from a request body. `DELETE` is idempotent and drops the seen price; a re-added line goes last.
- **Malformed line commands** (`@security`): quantity 0, 100, 500, negative, fractional, string, null or missing; a `price`, `seenPrice`, `productId` or unknown key; arrays, broken JSON, an empty body, deep nesting, 16 KiB + 1 (exactly 16 KiB is read); a path id that is not a UUID answers 400; other media types answer 415. Nothing is echoed or changed.
- **Malformed merges** (`@security`): `price`, `seenPrice`, `name`, `userId`, `username` or another unknown key; a missing, null or malformed `mergeId`; no, zero or 51 lines; duplicates (also by case); bad quantities and ids; deep nesting and 16 KiB + 1. No merge id is recorded, so the same id then merges for the first time with 50 lines.
- **404** (`@cross-14-24`): an unknown and an inactive Product get the same `404 NOT_FOUND`; a saved line of a deactivated Product stays `UNAVAILABLE` with nulls, keeps its seen price and can be lowered or removed, not re-added.
- **409 CART_FULL**: the 50th line is accepted, the 51st refused; existing lines stay editable; a merge into a full cart sums existing lines and lists the rest as `CART_FULL`; a removal makes room.
- **409 ACCOUNT_CLOSING** (`@cross-11-24`): a `CLOSURE_REQUESTED` account reads its cart; every write, including seen prices and a merge, is refused and changes nothing; the refused merge id is not consumed.
- **Merge** (`@regression`): quantities add, a sum above 99 is capped and reported, unavailable and unknown Products are listed, account lines come first, no seen price is recorded; the same id replays the stored lists whatever lines it carries; a new id merges again; a merge with nothing mergeable is recorded.
- **Ownership** (`@security`, `@cross-03-24`): a merge id is per User; another Customer never reads, changes or replays the first one's cart; a staff token reads only its own cart.
- **Routes**: other methods and unknown sub-paths are refused with 401, 403, 404 or 405 (outside the exact routes the deny-all rule answers 401, and the CSRF filter stops an unsafe method with 403 and its own `XSRF-TOKEN` cookie), with no other cookie and without changing the cart.

Tags: `@t24`, `@t24-T5`, `@t24-api`. Written test-first on 2026-12-05: every test fails on its first status assertion until the routes exist.
