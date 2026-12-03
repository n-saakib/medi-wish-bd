# `CatalogExportRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportRegressionIT.java)

## Purpose

Ticket 22 T6 regression, security and recovery tests (tags `integration`, `regression`, `security`) on the real API and PostgreSQL. R-5 (other HTTP methods) is intentionally covered once by browser case E2E-22-15, not here.

| ID | Method | Proves |
| --- | --- | --- |
| R-1 | `filesHoldOnlyTheCatalogColumnsAndNoCustomerCredentialOrOrderData` | Admin and Moderator CSV and XLSX have exactly the 15 headers; a registered Customer's username, mobile and email, every actor's token and staff usernames, and the words `password`, `token` and `order` appear in neither the CSV bytes nor the XLSX cell values (checked with `ApiAssertions.assertOmits`, which never prints values). The `order` check is a guard only: no Order data exists yet. |
| R-2 | `everyRequestIsAuthorizedAgainstTheCurrentSessionAndRole` | Anonymous `401` with `WWW-Authenticate: Bearer`, also with `format=pdf`; Customer and Delivery Person `403`, also with `format=pdf` (authentication, then role, then validation, as section 4.4 orders them); a token that exported before its session was revoked in `user_sessions` (`revoked_at`, `revoked_reason = 'logout'`) gets `401`; a Moderator token that exported before its role became Customer gets `403`; refusals are bounded envelopes, never file bytes. |
| R-3 | `aModeratorExportGrantsNoPriceChange` | After a Moderator export (its `CatalogImportRules.PRICE` cell is `11.50`), that Moderator's pricing `PUT` is `403`, a catalog `PUT` with `sellingPrice` is `400`, and the stored Product is unchanged. |
| R-4 | `exportsLogNeitherTheSearchTheTokenNorProductNames` | With `OutputCaptureExtension`, CSV and XLSX exports with a marker search (positive control: the matched Product is in the file) and a refused `format=pdf` export with the same search log neither the marker, the token nor Product names. Positive control: the capture contains the request filter's `HTTP response status=200` and `=400` lines. |
| R-6 | `theExportRouteDoesNotShadowTheStaffListOrDetailRoutes` | The staff list and detail are unchanged, `/api/staff/products/not-a-uuid` is still `400`, the export without `format` is `400`, and with it a file. |
| R-7 | `anExportDuringConcurrentRenamesIsOneConsistentSnapshot` | While another Admin renames the first 200 of 1,201 Products to the end of the order through the API, alternating CSV/XLSX exports each hold 1,201 distinct ids. Exports continue (at most 200) until at least 3 of them overlapped a committed rename (the rename count changed during the download), which is asserted; the renamer is joined in `finally`. The run prints the overlap count. |
| R-8 | `exportsLeaveNoTemporaryFiles` | After ten exports, no `medi-wish-catalog-*` file created since the test started remains in `java.io.tmpdir` (bounded 5 s poll for the controller's delete after the last byte). Failure cleanup is U-S2 and U-H1. |

## Verification

2026-11-30, working changes over `00accb4`, cluster 55433: the focused export IT run passed all 7 tests here; R-7 recorded 30 exports while 62 renames committed. After review changes (overlap counting), three R-7 runs printed 3 of 4, 3 of 3 and 3 of 3 exports overlapping committed renames (9, 12 and 14 renames).
