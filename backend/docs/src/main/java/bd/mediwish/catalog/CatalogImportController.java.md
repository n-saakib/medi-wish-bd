# `CatalogImportController.java`

Source: [CatalogImportController.java](../../../../../../../src/main/java/bd/mediwish/catalog/CatalogImportController.java)

Servlet-only staff routes of the catalog import (Ticket 21). Both consume `multipart/form-data` only (JSON is `415 INVALID_REQUEST`) and return `CatalogImportReport` with the fields `applied`, `rows`, `created`, `updated`, `unchanged`, `priceCellsIgnored`, `derivedCellsIgnored`, `problemRows` and `problems` (`row`, `column`, `code`, `product`).

| Route | Parts | Service call |
| --- | --- | --- |
| `POST /api/staff/catalog-imports/preview` | `file` | `CatalogImportService.preview(bytes, fileName, current)` |
| `POST /api/staff/catalog-imports` | `id` (import UUID), `file` | `CatalogImportService.apply(id, bytes, fileName, current)` |

Each handler calls `CatalogAuthorization.require(current, CatalogArea.CATALOG)` before inspecting parts or reading bytes, so a non-staff caller gets `403 ACCESS_DENIED` without the file being read (the security chain has already refused anonymous, Customer and DeliveryPerson callers).

The private `file(request, fields)` check copies the provenance rule of `ProductImageRequests.upload`: exactly one multipart file named `file` with a non-empty file name, and exactly the named text parts (none for preview, `id` for apply), each once and each present as a real body part. A missing, repeated or extra part, a field supplied only as a query parameter, an empty file name or a malformed `id` throws `InvalidCatalogException`, which is `400 INVALID_REQUEST`. Unreadable multipart input is a `MultipartException` (also `INVALID_REQUEST`); an oversized body keeps the global 3 MiB/4 MiB multipart limit and answers `INVALID_REQUEST`.

File errors, duplicate files and id reuse come from the service and are mapped by `ApiExceptionHandler` (`IMPORT_FILE_INVALID`, `IMPORT_COLUMNS_INVALID`, `IMPORT_TOO_MANY_ROWS`, `IMPORT_ALREADY_APPLIED`, `ID_CONFLICT`). The controller logs nothing; file names and contents never reach logs or error bodies.

## Verification

`CatalogImportControllerTest`; production security chain in `CatalogSecurityTest`.
