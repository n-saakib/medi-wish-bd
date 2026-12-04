# `CatalogImportControllerTest.java`

Source: [CatalogImportControllerTest.java](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogImportControllerTest.java)

Standalone MockMvc tests (`WebTestFixtures.catalogMvc`, real `ApiExceptionHandler`) over a mocked `CatalogImportService`, with synthetic actors.

| Test | Behavior |
| --- | --- |
| `previewAndApplyReturnTheReportWithExactFieldNames` | Preview (Moderator) and apply (with a real `id` part) pass the file bytes, file name and actor to the service and return the report; the JSON is compared strictly, so field names (including `derivedCellsIgnored` after `priceCellsIgnored`) and `null` problem fields are exact. |
| `malformedPartsAreInvalidRequestsWithoutServiceCall` | 17 shapes: no file, text part only, two files, an extra text or file part, an empty file name, a query parameter, apply without `id`, `id` only as a query parameter, `id` both as a query parameter and a body part (only the one-value-per-field check refuses it), `id` sent as a file part, a bad or repeated `id`, an extra part and two files on apply. Each is `400 INVALID_REQUEST` and the service is never called. |
| `jsonInsteadOfMultipartIs415` | JSON on either route is `415 INVALID_REQUEST`. |
| `nonStaffIsRefusedBeforeTheFileIsRead` | No principal, Customer and DeliveryPerson get `403 ACCESS_DENIED` even with malformed parts; the service is never called. |

4 tests. Verified 2026-12-01 on working changes over `00accb4` with the focused T4 command (136 tests passed) and the full unit suite (1,139 passed).
