# `PublicCartQuote.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicCartQuote.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicCartQuote.java)

The guest cart quote record `PublicCartQuote(lines, summary, pricedOn)` (Ticket 23 section 4.2), moved out of `PublicCartViews` and made public in Ticket 24 (E14) so the account cart can return it unchanged as its `cart` field. Lines are copied; the components (`PublicCartLine`, `PublicCartSummary`) stay package-private and serialize as before (V1).
