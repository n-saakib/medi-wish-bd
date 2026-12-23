# `CatalogImportControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogImportControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogImportControllerTest.java)

Standalone MockMvc over a mocked `CatalogImportService`. Preview and apply pass the file and actor through and return the report with exact field names. Each part rule (which parts, how many, names, a query parameter, the `id` form) is a `400 INVALID_REQUEST` without a service call, JSON is `415`, and non-staff are refused before the parts are read.
