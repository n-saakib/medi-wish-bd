# `CatalogImportDerivedIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogImportDerivedIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogImportDerivedIT.java)

## Purpose

Ticket 22.01 T5 integration and contract tests (tags `integration`, `contract`; IT-I1 also `sanity`): an export with the five derived columns imports through real multipart HTTP and PostgreSQL. Derived cells never reach a price, field or Discount, and the report's `derivedCellsIgnored` counts the rows whose derived cells differ from today's values. Uses fixture F4 from `CatalogExportDerivedIT` (seven Products, three Discounts). `REPORT_KEYS` fixes the nine report keys in order; `EDITED_A` and `EDITED_B` are hard-coded edits of rows A and B covering price, target type, kind, value and saving.

| ID | Method | Proves |
| --- | --- | --- |
| IT-I1 | `anExportWithDiscountsReimportsUnchangedForAdminAndModerator` | Each actor's own CSV and XLSX export previews and applies as 7 unchanged rows with `derivedCellsIgnored` 0; every Product and Discount row and the history counts are unchanged, and every Product view equals the one before. |
| IT-I2 | `editedDerivedCellsChangeNoPriceProductOrDiscount` | The same files with rows A and B edited, CSV and XLSX, Admin and Moderator: the same 7 unchanged rows, only `derivedCellsIgnored` is 2; no Product, Discount or history row changes, the active Discount list is the same, and every view still shows `F4_EXPECTED`. |
| IT-I3 | `anUnknownDerivedColumnRefusesTheFile` | An export with an extra `derived.foo` column is `400 IMPORT_COLUMNS_INVALID` on CSV preview and apply and XLSX preview, writing no import or catalog row; without it, the file previews (positive control). |
| IT-I4 | `derivedCellsIgnoredCountsOnlyRowsThatDifferFromTodaysValues` | Unedited files count 0 and edited ones 2, for both roles in preview and apply, with exactly `REPORT_KEYS`. An XLSX whose derived numbers became number cells (`90` for `90.00`) counts 0; a 15-column template file counts 0. Accepted limitation: after Discount P ends, the untouched rows B and F count (2) because the baseline is today's price. A replay returns the count stored at apply time (0, also in `catalog_imports`), while a new apply of the same bytes recomputes 2. |

Static helpers: `start` (the import harness with `MovableDiscountCalendar` fixed to `DiscountTestApi.TODAY`; also used by `CatalogExportRegressionIT` R-D4 and `CatalogImportQueriesIT`), `state` (every Product and Discount row as JSON in id order, plus Product and Discount history counts), `edit` (replaces one row's derived cells) and `csvFile` (BOM, RFC 4180 quoting, CRLF, as the export writes), the last three also used by R-D4; `xlsxFile` (text cells, optionally derived numbers as number cells) is local.
