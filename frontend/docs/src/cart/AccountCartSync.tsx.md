# `src/cart/AccountCartSync.tsx`

Source: [`src/cart/AccountCartSync.tsx`](../../../src/cart/AccountCartSync.tsx)

## Purpose and behavior

A client component that renders nothing, mounted once in the [root layout](../app/layout.tsx.md) inside `SessionProvider` (E4). While a session exists and no sign-out is pending, it calls `syncAccountCart` for the session generation (sign-in, registration or a restored session each start a new one), which merges the tab's guest cart first; otherwise it calls `resetAccountCart` and never calls the API. While signed in, a `visibilitychange` to `visible` reads the cart again (E11).

## Verification

[`useCart.test.tsx`](../../tests/useCart.test.tsx.md) (T24 U-F28).
