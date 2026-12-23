# `PublicCartViewsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartViewsTest.java)

Exact money in `PublicCartViews` (Ticket 23 U-B11 to U-B14): line money is the rounded unit amount times the quantity and never comes from the card's texts; a 50-line summary may exceed the `Money` limit; the summary counts AVAILABLE lines only and is `0.00` when empty. The JSON shape of a quote is proven by `PublicCartControllerTest`.
