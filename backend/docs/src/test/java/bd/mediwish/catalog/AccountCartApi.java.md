# `AccountCartApi.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountCartApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountCartApi.java)

Ticket 24 real-HTTP helper for `/api/user/me/cart` over `DiscountTestApi`: `register(role)` and `signIn(account)` (a synthetic User whose password the test keeps, so it can open a second session), `get`, `put`, `delete`, `merge`, `seen`, `seedLines`; the static `cart(response)` asserts a `200` with `no-store`, a request id, no `Set-Cookie`, exactly `cart`/`seenPrices`/`accountState`/`merge` (`accountState` is `ACTIVE` or `CLOSURE_REQUESTED`) and the Ticket 23 quote shape; `lines`/`lineIds` read the cart; `fingerprint(userId)` is every `cart_lines` and `cart_merges` row of a User as text, and `merges(userId)` counts merge rows. It holds no cart logic, so it has no unit test of its own.
