# `CatalogExportIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportIT.java)

## Purpose

Ticket 22 T5 integration and contract tests (tags `integration`, `contract`; IT-1 and IT-8 also `sanity`) for `GET /api/staff/products/export` on the real application and a run-owned PostgreSQL schema. Each test starts `CatalogTestApi` with `MovableDiscountCalendar` fixed to `DiscountTestApi.TODAY` (2020-01-15), downloads through `CatalogTestApi.download` (which itself asserts `Cache-Control: no-store` and a server `X-Request-ID`), and parses files back with the FastCSV reader and `fastexcel-reader`.

| ID | Method | Proves |
| --- | --- | --- |
| IT-1 | `adminCsvHasTheContractHeadersBomAndOneRowPerProductInNameOrder` | `200`, CSV content type (with or without the space Tomcat omits before `charset`), exact `Content-Disposition` `medi-wish-catalog-20200115.csv`, `Content-Length` equal to the body, `nosniff`, BOM, the 15 headers (`CatalogExportRows.HEADERS`, the import template order), and each row equal to the Product's staff detail view, in `lower(name)`, then `id` order although created out of order (the route is not `GET /products/{id}`); two names differing only by case tie on `lower(name)`, so the id tie-breaker decides regardless of collation. |
| IT-2 | `adminXlsxHoldsTheSameRowsAsStringCellsInTheProductsSheet` | Same rows in XLSX; sheet `Products`; every cell that has a value is a string cell (empty values may read as cells without a value). |
| IT-3 | `formulaTextIsGuardedOnceInCsvAndRawInXlsxWithQuotesAndLineBreaksInOneCell` | Name `=1+1`, brand `+A`, manufacturer `@B`, category `=Escaping category`, sale unit `-C` and a `'`-prefixed description gain exactly one `'` in CSV; the description with a quote, comma and CRLF stays one cell; XLSX holds the raw values. |
| IT-4 | `everyFilterExportsExactlyTheIdsTheStaffListReturns` | Literal `q=100%_`, each category, each status, `reviewRequired=true`, `reviewRequired=false` (equal to the unfiltered list of all 6) and two combinations export exactly the ids the staff list returns across all pages, in both formats; an export with `page=1&size=1` still holds all 6 ids (not export parameters). |
| IT-5 | `aFilterMatchingNothingExportsOnlyTheHeaderRow` | `200` with only the header row in both formats. |
| IT-6 | `moreThanTwoBatchesExportEveryProductOnceInOrder` | 1,201 SQL-inserted Products, 300 per name so ties span the 500-row batch boundaries, export in `ORDER BY lower(name), id` order with none missing or repeated, in both formats. |
| IT-7 | `moderatorReceivesTheSameRowsAsAdmin` | Moderator files parse to the Admin's rows in both formats. |
| IT-8 | `invalidFormatOrFiltersReturnTheBoundedInvalidRequestEnvelope` | Missing, empty, `pdf`, `CSV`, trailing-space format, 101-character `q`, bad `categoryId`, `status` and `reviewRequired` return `400 INVALID_REQUEST` with no `Content-Disposition`. |
| IT-9 | `anActiveDiscountLeavesTheStoredSellingPriceAndColumnsUnchanged` | With an active 10 % Product Discount (positive control: detail `effectivePrice` `10.35`), the file still has 15 columns and the stored `11.50` / `12.00` in the `CatalogImportRules.PRICE` and `MRP` columns. |

Static helpers (`start`, `threeProducts`, `named`, `insertProducts`, `expectedRow`, `assertFile`, `csv`, `xlsx`, `parse`, `ids`, `listIds`) are reused by `CatalogExportRegressionIT` and `CatalogExportQueriesIT`. `insertProducts` takes an optional fixed, test-owned SQL name expression over the series value `n`; `listIds` fails if a page is empty before `totalItems` ids are read. `expectedRow` follows the template order (id, version, kind, ... mrp). `EXPORT`, `id` and `threeProducts` are also used by `CatalogExchangeRoundTripIT`.

## Verification

2026-11-30, working changes over `00accb4`, UTF-8 cluster 55433 with a throwaway role: `.\mvnw.cmd -o verify "-Dit.test=CatalogExportIT,CatalogExportRegressionIT,CatalogExportQueriesIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"` passed 18 tests (9 here), BUILD SUCCESS. After review changes, the same run with `"-Dspring-boot.repackage.skip=true"` added passed 18 tests again.
