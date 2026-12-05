# `CartMergeTest.java`

Source: [`src/test/java/bd/mediwish/cart/CartMergeTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/CartMergeTest.java)

Unit tests of the pure merge rules `CartMerge.apply` (Ticket 24 U-B1 to U-B12): sums, the 99 cap and `capped` (exactly 99 is not capped), appends in guest order, an unlisted guest Product reported `UNAVAILABLE` without touching its account line or taking a slot, the 50-line limit and `CART_FULL`, an empty account, account order kept, and a seeded property test (seed 24, 2,000 generated carts) checking every invariant: each guest line in exactly one of `merged`/`notMerged`, `capped` a subset of `merged`, at most 50 lines, quantities 1-99, account order then guest order. 12 tests. Red run against a stub: 12 tests, 10 failures.
