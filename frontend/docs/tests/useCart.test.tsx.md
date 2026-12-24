# `tests/useCart.test.tsx`

Source: [`tests/useCart.test.tsx`](../../tests/useCart.test.tsx)

## Purpose

Mounted jsdom coverage for [`useActiveCart`](../src/cart/useCart.ts.md) and [`AccountCartSync`](../src/cart/AccountCartSync.tsx.md) inside the real `SessionProvider`, with the fake account-cart server as `authenticatedFetch`: T24 U-F24 with no session restored it is the guest cart, holding the tab's line, and the API is never called; T24 U-F25 signed in the lines are unknown and the count 0 until loaded, and a failed read is `failed`; T24 U-F26 absolute quantities, capped at 99, and a 51st Product refused as `full` without a request; T24 U-F27 a closing account sends nothing; T24 U-F28 one merge per session under StrictMode, a read on tab visibility, the account cart forgotten while a sign-out is still in flight, and no call after it.
