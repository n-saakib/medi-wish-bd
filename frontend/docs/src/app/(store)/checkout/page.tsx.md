# `src/app/(store)/checkout/page.tsx`

Source: [`src/app/(store)/checkout/page.tsx`](<../../../../../src/app/(store)/checkout/page.tsx>)

## Purpose

The `/checkout` route (Ticket 25). The cart, session and Delivery Fee are read in the browser, so the server renders [`CheckoutView`](../../../checkout/CheckoutView.tsx.md) in its loading state and sends no API request.

## Exports and behavior

`generateMetadata()` returns the title "Checkout" and `robots: { index: false, follow: false }`. `CheckoutPage()` renders `CheckoutView`.

## Verification

`npm run verify` builds the route; the Ticket 25 browser specs open it.
