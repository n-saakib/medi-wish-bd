# `CatalogExportDerivedIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportDerivedIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportDerivedIT.java)

## Purpose

Ticket 22.01 T5 integration and contract tests (tags `integration`, `contract`; IT-D1 also `sanity`) for the five derived columns of `GET /api/staff/products/export` on the real application and a run-owned PostgreSQL schema. Discounts are created through the staff API; `CatalogExportIT.start()` fixes the business date to `DiscountTestApi.TODAY` (2020-01-15). Expected derived cells are hard-coded, and also compared with the staff Products list, which is the acceptance oracle.

Fixture F4 (`f4`): Category P holds A (medicine 100.00 / MRP 120.00, review required), B (50.00), C (unpriced equipment), F (inactive 30.00) and G (equipment 4.00); Category Q holds D (80.00) and E (12.50). Discounts: A Product 10 %, P Category flat 5.00, E Product 13 %. `F4_EXPECTED`: A `90.00 PRODUCT PERCENTAGE 10 10.00` (beats P's 5.00), B and F `CATEGORY FLAT 5.00 5.00`, C five empty cells, D `80.00` and four empty cells, E `10.87 … 13 1.63` (1.625 rounds half up), G `4.00` with no Discount (the flat 5.00 is not below its price).

| ID | Method | Proves |
| --- | --- | --- |
| IT-D1 | `derivedCellsEqualTheStaffListAndTheHardCodedValuesInBothFormats` | Positive control: the staff list shows F4's values. In CSV and XLSX (every XLSX value a string cell, including numbers) the header is the 20 contract names, the ids equal the list's, every row has 20 cells whose derived cells equal the list's, F4 rows equal `F4_EXPECTED`, and the 15 stored cells equal the stored detail values (A's `sellingPrice` stays `100.00`). |
| IT-D2 | `theGreatestEligibleDiscountAppearsWithTiesAndOverPriceCases` | Ticket 16 selection: a larger Category flat 15.00 beats a Product 10 % (`85.00`); on equal savings the Product Discount wins (`190.00 PRODUCT PERCENTAGE 5 10.00`); a Category flat 20.00 is skipped for members priced 20.00 and 15.00 and applies to 50.00 (`30.00`). Files and list agree in both formats. |
| IT-D3 | `derivedValuesAndTheFileNameFollowOneBusinessDate` | A Discount starting tomorrow is absent today (`medi-wish-catalog-20200115.<ext>`, `40.00` and empty cells). With `MovableDiscountCalendar.advanceAfterFirstRead`, an export crossing Dhaka midnight keeps its first date for both prices and file name. After the date moves, files are `…20200116.<ext>` with `30.00 PRODUCT PERCENTAGE 25 10.00`, matching the detail view. |
| IT-D4 | `filtersSelectTheListedIdsAndNeverChangeDerivedValues` | Search, each Category, each status, `reviewRequired=true` and a combination export exactly the listed ids, and each filtered row equals the same row in the unfiltered file, in both formats. |
| IT-D5 | `everyRowOfThreeBatchesCarriesItsOwnDerivedValues` | 1,201 SQL-inserted priced Products interleaved across a 10 % Category and a plain one, with Product flat 3.00 Discounts on positions 499, 500, 999 and 1,000 (either side of both batch boundaries): every row in both formats carries its own expected derived cells, in list order. |
| IT-D6 | `moderatorExportsTheSameDerivedCellsAsAdmin` | The Moderator's own list shows F4's values, and the Moderator's files parse to the Admin's rows (header plus 7) with `F4_EXPECTED` derived cells, in both formats. |

`F4_KEYS`, `F4_EXPECTED` and `f4` are reused by `CatalogImportDerivedIT`; `discount` (a staff-API Discount starting on a given date with no end) and `priced` (an active priced equipment Product) also by `CatalogExportRegressionIT`, `CatalogExportQueriesIT` and `CatalogImportQueriesIT`. `rowsById`, `byId` and `assertStringCells` are local.
