# `PublicSearchController.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicSearchController.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicSearchController.java)

Anonymous `POST /api/products/search` (`consumes: application/json`). The body is read as `JsonNode`, parsed by `PublicSearchRequests.parse` and passed to `PublicSearchService.search`; the response is a `PublicSearchPage`. The query travels only in the body (S1): no query parameter, path variable, `GET` variant, principal, logging or caching.

Errors come from the shared `ApiExceptionHandler`: an invalid field, malformed JSON or an empty body is `400 INVALID_REQUEST`; a non-JSON `Content-Type` is `415` with the same `INVALID_REQUEST` envelope (the handler keeps `400` only for `/api/admin/users/` routes). `SecurityConfiguration.PUBLIC_PRODUCT_SEARCH` permits the route, skips CSRF and bounds the JSON body to 16 KiB before it is read.

Verification: `PublicSearchControllerTest` (3 unit tests), `CatalogSecurityTest`, `PublicSearchIT`.
