# `PublicSearchServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchServiceTest.java)

Mockito tests of `PublicSearchService`: the exact repository arguments; cards follow the ranked ids and skip unknown and unpriced Products; no match, or a page at or past the total, keeps the total without further queries; Products, images and prices are read once for the page and for the one day the ranking used. The SQL is proven by the `PublicSearch*IT` classes.
