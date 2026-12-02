# `PublicSearchControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchControllerTest.java)

Standalone MockMvc tests (style of `PublicCatalogControllerTest`) with a mocked `PublicSearchService`: a valid body reaches the service as the parsed, normalized request and the page serializes as the strict public JSON without the query; invalid fields, a control character, an array, malformed JSON and an empty body give `400 INVALID_REQUEST` with a request id and no echo, before the service is called; `text/plain` gives `415` with the `INVALID_REQUEST` envelope (V-10). 3 tests.
