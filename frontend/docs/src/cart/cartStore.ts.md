# `src/cart/cartStore.ts`

Source: [`src/cart/cartStore.ts`](../../../src/cart/cartStore.ts)

## Purpose and behavior

The guest cart (Ticket 23, D1, D2, E7): one module-level client store kept in memory and in one `sessionStorage` entry, `mediwish.cart`, as `{"v":1,"lines":[{productId,quantity,seenPrice,name,saleUnit}]}`. It lasts for the browser tab and survives a reload; it never goes to a cookie, `localStorage` or the server. A line holds only what the shopper saw (price, name, Sale Unit) so `/cart` can show the line while the quote loads or fails and report a price change; every displayed price still comes from the API quote. It follows the [`searchState`](../storefront/searchState.ts.md) pattern and reads nothing at import time.

- `parseStoredCart(raw)` keeps valid lines in order: id lower-cased and a UUID, quantity an integer 1–99, `seenPrice` matching `moneyPattern`, name 1–160 and Sale Unit 1–80 characters; it drops duplicate ids (first kept), unknown keys and lines past 50. Another version, bad JSON or a wrong shape is an empty cart.
- `readCart()` returns the same array until the next change (as `useSyncExternalStore` requires) and never writes; a cleaned value is saved only at the next change.
- `addToCart(id, quantity, shown)` returns `added`, `capped` (an existing line grows to at most 99), `full` (a new Product when there are 50 lines) or `invalid`. An existing line keeps its first shown values.
- `setCartQuantity` clamps to 1–99 and ignores a non-integer; it and `removeFromCart` do nothing (and notify nobody) for an id not in the cart.
- `acknowledgePrices(quote)` stores the quoted price, name and Sale Unit of AVAILABLE lines only when the quote matches the cart line for line (D6: name and Sale Unit refresh silently); it writes nothing when nothing changed.
- `clearCart()` empties memory and storage and notifies; [`SessionProvider`](../auth/SessionProvider.tsx.md) calls it at sign-out only (D4/E6).
- `useCart()` has a `null` server snapshot (E13), so the server and hydration render no lines; `useCartCount()` (0 until read) and `useCartLine(id)` derive from it.
- Blocked storage (a throwing `sessionStorage` or its getter) leaves an in-memory cart.
- `resetCartForTests()` forgets the cache and listeners.

Exports also `cartStorageKey`, `maxCartLines` (50), `maxLineQuantity` (99) and the types `CartLine`, `ShownProduct`, `AddOutcome`.

**Ticket 24 (E2, E3).** The entry is now saved as `{"v":2,"mergeId","lines"}`; a version 1 value is still read (with no merge id) and another version is an empty cart. `readMergeId()` returns the stored id or `null` (a malformed one reads as `null`); `ensureMergeId()` creates one with `crypto.randomUUID()` and saves it before returning, so a merge is never sent with an unsaved id. Adding, changing or removing a line saves a new id (the selection changed); `acknowledgePrices` keeps it. `clearCart()` and `resetCartForTests()` forget it. Signed in, the controls use the [account cart](accountCartStore.ts.md) instead, through [`useActiveCart`](useCart.ts.md); this store keeps the guest lines until they are merged.

## Verification

[`cartStore.test.ts`](../../tests/cartStore.test.ts.md) (U-F1–U-F16).
