# `CatalogExportQueriesIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportQueriesIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportQueriesIT.java)

## Purpose

Ticket 22 T7 nonfunctional checks (tag `integration`) with 5,000 SQL-inserted synthetic Products. Since Ticket 22.01 the Products are priced (`insertPricedProducts`) and a Category 10 % Discount and a Product flat 1.00 Discount exist, so every batch really runs its one candidate-Discount query (E8). Tests start through `CatalogExportIT.start()` (fixed business date, production `socketTimeout=3`).

| ID | Method | Proves |
| --- | --- | --- |
| Q-1 | `statementCountGrowsOnlyPerBatchNotPerRow` | Hibernate prepared-statement counts (including request authentication) for a 500-row and a 5,000-row CSV export, after one warm-up: the difference is at most 27 (a page query, a count and at most one pricing query per extra batch) and the 5,000-row figure is under 50. Positive control: every 500-row file row carries `9.00`, `CATEGORY`, `PERCENTAGE`, `10`, `1.00`, and the 5,000-row file holds a `19.00`, `PRODUCT`, `FLAT`, `1.00`, `1.00` row. |
| Q-2 | `fiveThousandProductsExportInBothFormatsUnderTheProductionSocketTimeout` | Prints, without asserting, wall time and size of the 5,000 priced, partly discounted Product CSV and XLSX exports (2,500 in a discounted Category, 2,500 in a plain one) (only durations and sizes are printed). |
| Q-3 | same method | The application's datasource URL matches `[?&]socketTimeout=3(&|$)`, the production value that `CatalogExportIT.start()` keeps, and both 5,000-row exports succeed with 5,000 distinct ids. |

## Verification

Ticket 22 baseline (unpriced Products, before the derived columns): 2026-11-30, working changes over `00accb4`, cluster 55433: both tests passed. Recorded: statements 5 (500 rows) and 23 (5,000 rows); CSV 149 ms / 724,042 bytes; XLSX 313 ms / 484,808 bytes (local machine, informational, far under the 5 s E10 limit). Rerun after review changes: statements 5 and 23 (difference exactly 18, the bound); CSV 136 ms / 724,042 bytes; XLSX 333 ms / 484,823 bytes.
