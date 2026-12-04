# `src/app/(store)/cart/page.tsx`

Source: [`src/app/(store)/cart/page.tsx`](<../../../../../src/app/(store)/cart/page.tsx>)

## Purpose

The `/cart` route (Ticket 23). The cart lives in the browser tab, so the server renders [`CartView`](../../../cart/CartView.tsx.md) in its loading state ("Updating prices…") and sends no API request.

## Exports and behavior

`generateMetadata()` returns the title "Cart" and `robots: { index: false, follow: false }`. `CartPage()` renders `CartView`.

## Verification

`npm run verify` builds the route; E2E-23-09 checks the server HTML and noindex.
