# `src/cart/CartLink.tsx`

Source: [`src/cart/CartLink.tsx`](../../../src/cart/CartLink.tsx)

## Purpose and behavior

The header cart link in [`SiteHeader`](../shell/SiteHeader.tsx.md) (Ticket 23). It links to `/cart` with the `cart` icon and a visible "Cart" text (class `cart-link-text`, not `label-text`, so it is never clipped on phones), and a `.count-dot` with the number of Products (lines, not Sale Units) once there is at least one. The icon and the dot share a `.cart-icon` wrapper, so the dot is drawn on the icon's top-right corner and never covers the "Cart" text. The accessible name is `cart.headerCount`, "Cart, N Product(s)"; the dot is `aria-hidden`. It does not depend on the session, so it shows while the session restores. The count is 0 in the server HTML and the stored count after hydration.

**Ticket 24.** The count comes from [`useActiveCart`](useCart.ts.md): signed in it counts the account cart's lines and is 0 while that cart is loading or could not be read.

**Ticket 65.** Numbers shown here go through `useFormatter().number(…, { useGrouping: false })`, so Bangla shows Bengali digits; English output is unchanged.

## Verification

[`SiteHeader.test.ts`](../../tests/SiteHeader.test.ts.md) (U-F47); [`cart.spec.ts`](../../tests/browser/cart.spec.ts.md) checks the 320 px text, focus ring and 44 px target.
