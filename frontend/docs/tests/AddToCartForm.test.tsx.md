# `tests/AddToCartForm.test.tsx`

Source: [`tests/AddToCartForm.test.tsx`](../../tests/AddToCartForm.test.tsx)

## Purpose

Mounted jsdom coverage for the [Product page cart form](../src/cart/AddToCartForm.tsx.md) (Ticket 23): one labelled quantity input at 1, no price or View cart yet; `0`, `100`, empty, `2.5` and `abc` show the quantity message with `aria-invalid` and `aria-describedby` pointing at it, and store nothing (U-F30); the field sits in a form whose only submit button is Add to cart, and submitting it (what Enter does) adds; adding 3 stores the line with the shown values and offers View cart, and the stepper stays within 1–99, moving blank, `0`, `abc`, `100` and `150` into range, with a focused button that disables itself handing focus to the other (U-F31); the capped (U-F32) and full (U-F33) messages; messages use a polite live region without a status or alert role, and a second Add to cart with the same outcome puts a new message node in it.
