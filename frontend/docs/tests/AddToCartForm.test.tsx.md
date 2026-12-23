# `tests/AddToCartForm.test.tsx`

Source: [`tests/AddToCartForm.test.tsx`](../../tests/AddToCartForm.test.tsx)

## Purpose

Mounted jsdom coverage for the [Product page cart form](../src/cart/AddToCartForm.tsx.md) (Ticket 23): `0`, `100` and `2.5` show the quantity message, politely and with no status or alert role, with `aria-invalid` and `aria-describedby` pointing at it, and store nothing (U-F30); the form starts with one labelled quantity input at 1 and no price or View cart, its only submit button is Add to cart, and submitting it (what Enter does) with 3 stores the line with the shown values and offers View cart; the stepper stays within 1–99, moving blank, `abc` and `150` into range, with a focused button that disables itself handing focus to the other (U-F31); the capped (U-F32) and full (U-F33) messages; and a second Add to cart with the same outcome puts a new message node in it.
