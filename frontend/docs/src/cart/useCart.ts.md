# `src/cart/useCart.ts`

Source: [`src/cart/useCart.ts`](../../../src/cart/useCart.ts)

## Purpose and behavior

`useActiveCart()` is the one cart every storefront control uses (E1). Without a session, or while signing out, it is the tab's [guest cart](cartStore.ts.md). With one, it is the [account cart](accountCartStore.ts.md): `lines` is `null` and `count` 0 until the cart of the current session generation is `ready`; `loading` and `failed` let **Add** wait; `closing` and `failure` explain a refused edit.
In account mode `add(id, quantity, shown)` computes the absolute quantity from the loaded copy: `closing` sends nothing, a 51st Product is `full`, a total over 99 is sent as 99 and returns `capped`, otherwise `added`. `setQuantity` clamps to 1–99 and `remove` sends quantity 0. The outcomes match the guest cart's, so the controls treat both alike.

## Verification

[`useCart.test.tsx`](../../tests/useCart.test.tsx.md) (T24 U-F24–U-F27); [`accountCartView.test.tsx`](../../tests/accountCartView.test.tsx.md).
