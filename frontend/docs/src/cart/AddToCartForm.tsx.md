# `src/cart/AddToCartForm.tsx`

Source: [`src/cart/AddToCartForm.tsx`](../../../src/cart/AddToCartForm.tsx)

## Purpose and behavior

The Product page cart form, under the Sale Unit in [`ProductDetailsView`](../storefront/ProductDetailsView.tsx.md) (Ticket 23). A `<form>` with a text field (`inputMode="numeric"`, screen-reader-only label "Quantity") between − and +, and **Add to cart** as its only submit button, so Enter in the field adds too; it adds that many Sale Units at the shown price.

- − and + move the typed whole number (blank or not digits counts as 0) by one and keep the result within 1–99: blank, `0` or `abc` + gives 1, `100` − gives 99. − is disabled at 1 or below, + at 99 or above; a focused stepper button that becomes disabled hands focus to the other one.

- A value that is not a whole number 1–99 shows "Enter a quantity from 1 to 99." with `aria-invalid`, and the field's `aria-describedby` points at that message; nothing is stored.
- Otherwise the result is "Added to cart.", the `capped` text naming the Sale Unit (the line stopped at 99) or the `full` text; then a **View cart** link to `/cart` appears.
- Messages are in a visible `<p aria-live="polite">` without a status or alert role; nothing is kept across a reload. The message sits in a span keyed by a submission counter, so pressing Add to cart again with the same outcome inserts a new node and is announced again.

**Ticket 24.** The form uses [`useActiveCart`](useCart.ts.md). Signed in, **Add to cart** is disabled and `aria-busy` while the account cart loads, disabled after a failed read, and a submission is ignored meanwhile; a refused or failed edit for this Product after the last submission replaces the message with its reason (`full`, `closing`, `updateFailed`). **View cart** shows after `added`, `capped` or `full`.

## Verification

[`AddToCartForm.test.tsx`](../../tests/AddToCartForm.test.tsx.md) (U-F30–U-F33); browser specs E2E-23-08 and E2E-17-14.

## Ticket 65

The quantity is a typed numeric field (`digitHandlers`): Bengali digits typed show as Latin, and the quantity checks read `latinDigits(text)`.
