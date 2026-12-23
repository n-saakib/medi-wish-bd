# `CatalogImportDerivedIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogImportDerivedIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogImportDerivedIT.java)

## Purpose

Ticket 22.01 (tags `integration`, `contract`, `security`): a file exported with its five derived columns imports through real multipart HTTP and PostgreSQL. No derived cell reaches a price, field or Discount, and `derivedCellsIgnored` counts the rows whose derived cells differ from today's values. Uses fixture F4 of `CatalogExportIT`.

| IDs | Method | Proves |
| --- | --- | --- |
| IT-I1, IT-I2, R-D4 (`sanity`, `regression`) | `anExportReimportsUnchangedAndEditedDerivedCellsChangeNothing` | Each role's CSV and XLSX export, guarded text included, applies as unchanged rows with count 0; edited derived cells count 2 and change no Product, Discount or history row; a new row with filled derived cells and empty price cells is created as `NEEDS_PRICE` with no price and no Discount; a stored value that starts like a formula is still refused as `FORMULA`. |
| IT-I4, P7a | `derivedCellsIgnoredCountsOnlyRowsThatDifferFromTodaysValues` | Unedited files count 0 and edited ones 2, with exactly the nine report keys; numeric XLSX cells compare by value; a 15-column file counts 0; after a Discount ends the untouched rows it priced count; a replay returns the stored count. |

`REPORT_KEYS` fixes the report keys in order; `EDITED_A` and `EDITED_B` are hard-coded edits of F4 rows A and B. `xlsxFile` (text cells, optionally derived numbers as number cells) is also used by `StaffCatalogImportIT`.
