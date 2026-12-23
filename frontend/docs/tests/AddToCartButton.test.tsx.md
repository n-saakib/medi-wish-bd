# `tests/AddToCartButton.test.tsx`

Source: [`tests/AddToCartButton.test.tsx`](../../tests/AddToCartButton.test.tsx)

## Purpose

Mounted jsdom coverage for the [card cart control](../src/cart/AddToCartButton.tsx.md) (Ticket 23): Add becomes a stepper at 1 with focus on Increase and a polite live region without a status role (U-F24); − at 1 removes the line and focuses Add (U-F26); + is disabled at 99, a focused + hands focus to −, each press is stored and no stock or reservation wording shows (U-F27); a Product whose values the store refuses is not added and nothing is announced; a full cart keeps Add with one visible `full` text outside the live region, and pressing Add again puts a new message node in the live region (U-F28); two clicks in one `act()` add 1 (U-F29); a Product already in the cart renders Add on the server and its stepper after `hydrateRoot` with no error, and follows another surface's change (U-F49).
