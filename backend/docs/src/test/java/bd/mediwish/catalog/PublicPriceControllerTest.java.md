# `PublicPriceControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicPriceControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicPriceControllerTest.java)

The anonymous current-price JSON, compared exactly for a category percentage (value `10`), a Product flat amount (`15.00`, no MRP) and an undiscounted price (null discount, saving `0.00`), with `no-store` and a request id. This also proves the shared `PublicCatalogViews.price` formatting. Malformed ids and an empty price share `NOT_FOUND`. Real token-ignore behavior is exercised by `RouteSecurityTest` and the real-HTTP `PublicCatalogIT`.
