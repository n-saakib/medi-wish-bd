# `StaffCatalogImportIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffCatalogImportIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffCatalogImportIT.java)

## Purpose

The catalog import through real multipart HTTP and PostgreSQL (tags `integration`, `contract`, `security`). Tests start the import harness with `MovableDiscountCalendar` fixed to `DiscountTestApi.TODAY`. The derived columns of an exported file are `CatalogImportDerivedIT`; callers and roles of the two routes are rows of `RouteAccessIT`.

| Method | Proves |
| --- | --- |
| `moderatorPreviewsAppliesAndReplaysCsvAndXlsxThenAdminPricesAndRestartKeepsTheReplay` | Preview writes nothing; apply, replay, `409 ID_CONFLICT` and `IMPORT_ALREADY_APPLIED`; CSV and XLSX agree; an update-only file may be imported twice; a mixed file is all or nothing; history and `catalog_imports` carry actor and request id; a replay survives a restart. The catalog version rises by one per applied import that writes and for nothing else. |
| `importRowsAreRefusedExactlyWhereTheEquivalentSingleEditIsRefused` | A row is refused, with its column and code, exactly where the same single edit is refused; the preview already reports a stale version. |
| `moderatorHiddenAndFormulaPriceCellsNeverChangePrices` | A Moderator's hidden or formula price cells change nothing; an Admin who becomes a Moderator between preview and apply cannot price. |
| `everyInvalidOrHazardousFileIsRefusedAndTheServiceStaysReady` | Every XLSX hazard, broken CSV, wrong extension, unknown column, 1,001 rows and 3.5 MiB is refused with a body under 512 bytes and nothing stored; a 3 MiB file of 1,000 rows is accepted. |
| `logsAndErrorBodiesOmitFileNamesAndCellValues` | Logs and error bodies hold no file name or cell value. |
| `oneThousandUpdateRowsPreviewAndApplyInBoundedStatements` | On priced, discounted data a 1,000-row preview uses at most 11 statements and the apply at most 7 a row (V-5). |
| `aFailedBumpRollsAOneRowCatalogImportBackAndTheSameRetryApplies` | With the catalog version update revoked, a one-row import is `500` with nothing committed; the same id applies once it works (U6). |
| `anImportedProductIsPublicAtOnceAndACategoryMoveChangesItsDiscount` | An imported active priced Product is public and an unpriced one is not; an import that moves it into a discounted Category changes its price and no Discount row. |

The static `expected(...)` report helper builds all nine keys (the six-count form sets `derivedCellsIgnored` to 0) and `problem(...)` one problem entry; `ConcurrentCatalogImportIT` and `CatalogImportDerivedIT` use them, and the latter also `start`.
