# `CartMergeTest.java`

Source: [`src/test/java/bd/mediwish/cart/CartMergeTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/CartMergeTest.java)

The pure merge rules `CartMerge.apply` (Ticket 24 U-B1, U-B4 to U-B11). A sum table around the 99 cap (exactly 99 is not `capped`); account order kept and new lines appended in guest order; the 50-line limit with `CART_FULL` while a held line still sums; an unlisted Product reported `UNAVAILABLE` without touching its account line or taking a place. A seeded property test (seed 24, 2,000 carts) checks every invariant. An empty guest list cannot reach the rule (the parser refuses it); replay protection is proven by `AccountCartServiceTest`.
