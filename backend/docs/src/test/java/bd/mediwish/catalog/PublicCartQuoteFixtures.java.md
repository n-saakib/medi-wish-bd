# `PublicCartQuoteFixtures.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartQuoteFixtures.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartQuoteFixtures.java)

Public test helper (Ticket 24) that builds `PublicCartQuote` values for unit tests outside the `catalog` package, whose quote component records stay package-private: `empty(pricedOn)` and `sample(available, unavailable, pricedOn)`, the plan section 4.2 example (one discounted AVAILABLE line, one UNAVAILABLE line with explicit nulls). Synthetic catalog text only.
