# `src/cart/accountCartStore.ts`

Source: [`src/cart/accountCartStore.ts`](../../../src/cart/accountCartStore.ts)

## Purpose and behavior

The signed-in Customer's cart (Ticket 24, E1, E4–E6, E13): a module-level client store, read through `useSyncExternalStore`, holding the server copy of `/api/user/me/cart` for one session generation. It keeps nothing in browser storage.

- State: `generation`, `status` (`idle`, `loading`, `ready`, `failed`), the projected `cart` and `seenPrices`, the shown `lines` (each with `changed` while an edit to it is pending), `pending`, `mergeFailed`, `closing`, `updateFailed`, the last `failure` (`{productId, reason, serial}`, reason `full`, `closing` or `updateFailed`) and `names` (the last name and Sale Unit seen per Product, so a line no longer sold keeps its name).
- `syncAccountCart(client, generation)` runs once per generation (StrictMode-safe): with guest lines it ensures the guest merge id and sends one merge; on success it clears the guest cart if its merge id is unchanged and writes the [merge notice](mergeNotice.ts.md). A `401` is left to the session; `ACCOUNT_CLOSING` sets `closing`; any other failure sets `mergeFailed` and the cart is read instead. Without guest lines it reads the cart. A read failure is `failed` only when no copy has loaded yet.
- While a merge is on its way, `reloadAccountCart()` does nothing: a read taken before the merge commits could otherwise answer later in request order and hide the merged lines, and a following **Add** would then overwrite a merged quantity. A merge answer that is still older than a copy already applied triggers one more read.
- `reloadAccountCart()` reads again (`failed` becomes `loading`), or retries the merge with the same id when `mergeFailed`, the account is not closing and guest lines remain.
- `setAccountQuantity(id, quantity, shown?)` (0 removes) and `removeAccountLine(id)` work only when `ready`. The edit shows at once; commands go one at a time as absolute quantities, and a no-op is skipped. An answer is applied only when its request number is newer than the last applied (Rec-4); a stale one triggers a read. On failure queued edits are dropped: `ACCOUNT_CLOSING` sets `closing`, `CART_FULL` records `full` and reloads (and also sets `updateFailed` when it dropped queued edits of other Products, since those revert), anything else sets `updateFailed` and reloads. While `closing`, an edit records `closing` and sends nothing.
- Every applied answer sets `closing` from its `accountState` (`CLOSURE_REQUESTED`), so a closing account is read-only from its first read, before any refused write, and a later `ACTIVE` answer lifts it (accepted 2026-12-06). A write refused with `ACCOUNT_CLOSING` (`refusedAsClosing`) also marks every earlier request as answered, so a slower read sent before the refusal cannot lift the state again. Lifting does not retry a merge that was refused for closing; those guest lines merge at the next page load.
- `markAccountPricesSeen(key)` sends `PUT …/seen-prices` once per key of unseen prices; after a failure other than `ACCOUNT_CLOSING` the same key may be sent again.
- `resetAccountCart()` forgets the session's cart (sign-out, no session, tests); `readAccountCart()`, `useAccountCart()` (server snapshot: the initial state) and `failureSerial()` read it.

It logs nothing.

## Verification

[`accountCartStore.test.ts`](../../tests/accountCartStore.test.ts.md) (T24 U-F10–U-F20, Rec-4); [`useCart.test.tsx`](../../tests/useCart.test.tsx.md); [`accountCartView.test.tsx`](../../tests/accountCartView.test.tsx.md).
