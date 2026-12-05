# `PublicCartViewsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartViewsTest.java)

Unit tests of `PublicCartViews` (Ticket 23 U-B11 to U-B15): exact line money (`0.01 x 99 = "0.99"`, `9999999.99 x 99 = "989999999.01"`); the rounded per-unit saving multiplied, not recomputed (33.33 with 10 % x 3 gives `"90.00"` and `"9.99"`); a 50-line summary of `"49499999950.50"` beyond the `Money` limit; AVAILABLE-only sums and `"0.00"` when empty; the UNAVAILABLE line serialized with explicit nulls, a lower-case id and a 2-decimal summary; `money` scale 2; `PublicCartProduct` without an `id`. Two further cases check the AVAILABLE line's exact JSON (card mapped, price view kept) and that line money comes from the `EffectivePrice`, not the card's strings (views half of U-B22). 7 tests.
