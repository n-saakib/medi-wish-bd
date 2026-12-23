# `CatalogControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogControllerTest.java)

The staff catalog HTTP boundary through `WebTestFixtures.catalogMvc`: the real controller, request parsing, exception advice and correlation filter, with mocked services. Authorization and filter policy have their own web tests.

- **Refused requests** (400, `no-store`, a server-made request ID, exactly the `INVALID_REQUEST` envelope, no service call): one table each for list query parameters, path IDs and bodies. One parser stands behind each group, so there is one row per rule and boundary; every route keeps a row per required field, and each create route a malformed body `id`. Money formats are in `MoneyTest`.
- **Lists and detail**: defaults and explicit filters, with every Product status, reach the service, unknown parameters are ignored, and the public projections are compared exactly.
- **Updates**: exact projections, upper-case path IDs, versions 0 to `Long.MAX_VALUE`, decimal-string prices, and omitted or null optional fields.
- **Creates**: 201 for a new Category or Product and 200 with the stored state for a retry.
- **Service failures**: not found, name taken, stale, price required and an invalid domain request keep their bounded envelope and echo nothing.
