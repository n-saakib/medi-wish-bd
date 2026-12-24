# `PublicCatalogControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java)

Standalone MVC over a mocked read model: the public JSON shapes compared strictly, the category page default, ignored query parameters, one `NOT_FOUND` for every malformed or repeated page and malformed id before the read model, and a past-last page passed on. Ticket 18 U1-09 to U1-11: `GET /api/discounted-products` serializes only `items` in service order and ignores query parameters and Bearer headers. `PublicCatalogIT` covers the database behavior.
