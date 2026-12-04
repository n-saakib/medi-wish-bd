# `tests/CartLink.test.tsx`

Source: [`tests/CartLink.test.tsx`](../../tests/CartLink.test.tsx)

## Purpose

Mounted jsdom coverage for the [header cart link](../src/cart/CartLink.tsx.md) (Ticket 23, U-F47): it links to `/cart` with a decorative icon and a visible "Cart" text that is not `label-text`; the count dot is absent at 0, sits in the icon's `.cart-icon` wrapper, and counts lines with a plural accessible name, following the store; in [`SiteHeader`](../src/shell/SiteHeader.tsx.md) it is the only link while the session restores and follows the account link afterwards, in a navigation named "Account and cart".
