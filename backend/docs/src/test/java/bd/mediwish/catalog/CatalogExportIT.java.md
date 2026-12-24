# `CatalogExportIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportIT.java)

## Purpose

`GET /api/staff/products/export` on the real application and a run-owned PostgreSQL schema (Tickets 22 and 22.01; tags `integration`, `contract`, `security`). Every test starts `CatalogTestApi` with `MovableDiscountCalendar` fixed to `DiscountTestApi.TODAY` (2020-01-15) and `socketTimeout=3`, and parses files back with FastCSV and `fastexcel-reader`. Expected cells are hard-coded and compared with the staff list. Callers and roles of the route are rows of `RouteAccessIT`.

| IDs | Method | Proves |
| --- | --- | --- |
| IT-1-IT-3, IT-7, IT-9, IT-D1, IT-D2, IT-D6, R-1, R-D1, R-D2 (`sanity`) | `bothFormatsAndBothRolesHoldTheContractColumnsAndDerivedCellsAndNothingElse` | One catalog (fixture F4, the greatest-Discount cases, an MRP Product, formula and full-width text, two names that differ only by case) downloaded as CSV and XLSX by an Admin and a Moderator: headers, file name, BOM, sheet `Products`, text cells, `lower(name), id` order, stored cells as the staff detail shows them, hard-coded derived cells equal to the staff list, the CSV byte for byte, the formula guard in CSV and raw text in XLSX, `Cache-Control: no-store` and `X-Request-ID`, and no customer, credential or Order data. |
| IT-4, IT-5, IT-D4 | `everyFilterExportsExactlyTheIdsTheStaffListReturns` | Each filter exports the ids the staff list returns, and each row equals the unfiltered export's row; `page` and `size` are ignored; no match gives only the header. |
| IT-D3, E2 | `derivedValuesAndTheFileNameFollowOneBusinessDate` | A Discount starting tomorrow is absent today and present after the date moves; one export reads the date once. |
| IT-6, IT-D5, Q-1, Q-3, E8 | `moreThanTwoBatchesExportEveryProductOnceInOrderAtAFixedCostPerBatch` | 1,201 priced Products with Category and Product Discounts across the 500-row batch boundaries: every row once, in order, with its own derived cells; two more batches cost at most 6 statements and the whole export under 50; the datasource URL keeps `socketTimeout=3`. |
| IT-8 (`sanity`) | `invalidFormatOrFiltersReturnTheBoundedInvalidRequestEnvelope` | A bad `format` or filter is `400 INVALID_REQUEST` with no `Content-Disposition`. |
| R-7, R-D5 (`regression`) | `anExportDuringConcurrentCatalogAndDiscountCommitsIsOneSnapshot` | At least three exports overlap a rename and a Discount commit; each holds every Product once and is wholly discounted or wholly undiscounted. |
| R-4, R-D6 | `exportsLogNeitherTheSearchTheTokenNorCatalogData` | Logs hold both request outcomes and no search text, token, Product name, price or Discount value. |
| R-8 | `exportsLeaveNoTemporaryFiles` | Ten downloads leave no `medi-wish-catalog-*` temporary file. |

Shared with `CatalogImportDerivedIT`, `StaffCatalogImportIT` and `ApiLocaleIT`: `EXPORT`, `HEADER_NAMES`, `DERIVED`, `parse`, `ids`, `derivedOf`, `discount` (a staff-API Discount starting on a given date with no end) and fixture F4 (`F4`, `f4`, `F4_KEYS`, `F4_EXPECTED`): Categories P and Q, Products A to G and Discounts on A (10 %), P (flat 5.00) and E (13 %).
