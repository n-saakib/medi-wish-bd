# `src/cart/mergeNotice.ts`

Source: [`src/cart/mergeNotice.ts`](../../../src/cart/mergeNotice.ts)

## Purpose and behavior

The outcome of a guest-cart merge, shown once on `/cart` (E5, E12). `buildMergeItems(outcome, guestLines, cart)` lists, in the guest cart's order and with the names the guest tab saw, each Product that was `capped` (with its Sale Unit), not merged because the cart was `full` or the Product is `unavailable`, and each merged AVAILABLE line whose current `price.price` differs from the guest's seen price (`price`, with the previous price). A clean merge has no items.

`writeMergeNotice(items)` keeps the items in memory and in `sessionStorage` under `mediwish.cartMerge` as `{"v":1,"items":[…]}`, and writes nothing for an empty list. `parseMergeNotice(raw)` accepts only version 1 with 1–100 items, a known kind, a name of 1–160 and a Sale Unit of 1–80 characters and money strings; any bad item rejects the whole value, and unknown keys are dropped. `useMergeNotice()` reads it. Once `/cart` shows it, `holdMergeNotice()` removes the stored copy; `releaseMergeNotice()` forgets it from memory on the next task, unless the page holds it again at once (a re-render or StrictMode). `clearMergeNotice()` is called by [`SessionProvider`](../auth/SessionProvider.tsx.md) at sign-out and when a session expires. Blocked storage keeps the notice in memory only.

## Verification

[`mergeNotice.test.ts`](../../tests/mergeNotice.test.ts.md) (T24 U-F21–U-F23); [`accountCartView.test.tsx`](../../tests/accountCartView.test.tsx.md) (U-F39); [`SessionProvider.test.ts`](../../tests/SessionProvider.test.ts.md) (U-F41).
