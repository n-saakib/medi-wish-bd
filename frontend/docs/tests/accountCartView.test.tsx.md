# `tests/accountCartView.test.tsx`

Source: [`tests/accountCartView.test.tsx`](../../tests/accountCartView.test.tsx)

## Purpose

Mounted jsdom coverage of the signed-in cart UI inside the real `SessionProvider` with [`AccountCartSync`](../src/cart/AccountCartSync.tsx.md) and the fake account-cart server: T24 U-F29 the card's **Add** is disabled and `aria-busy` while loading, disabled after a failed read, sends the absolute quantity, and after `CART_FULL` returns to **Add** with the reason; T24 U-F30 the Product page form waits while loading and caps at 99; T24 U-F31 the header count is 0 until loaded. On [`/cart`](../src/cart/CartView.tsx.md): T24 U-F32 the server copy without a quote request or sign-in prompt; U-F33 − at 1 removes the line; U-F34 a pending edit hides the line total and makes the summary `aria-busy`; U-F35 a failed read shows one alert and Try again; U-F36 a failed merge alert whose Try again resends the same merge id; U-F37 a closing account keeps focusable `aria-disabled` controls that do nothing; U-F38 a failed update shows a role-less danger notice and the server quantity; U-F39 the merge outcome and a price change are said once and prices are marked seen once; U-F40 a line no longer sold keeps a neutral name and only Remove; while the session restores, an empty tab cart shows loading rather than "Your cart is empty".

**Ticket 25.** The anonymous fake answers the Delivery Fee route; U-F32 now expects that read as the only anonymous request. T25 U-F13 covers Delivery, Total and **Checkout** on the account `/cart`, all hidden while an edit is pending, no link for a closing account, and the link for a staff session.
