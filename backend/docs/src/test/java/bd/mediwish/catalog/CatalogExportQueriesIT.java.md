# `CatalogExportQueriesIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportQueriesIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportQueriesIT.java)

## Purpose

Ticket 22 T7 nonfunctional checks (tag `integration`) with 5,000 SQL-inserted synthetic Products.

| ID | Method | Proves |
| --- | --- | --- |
| Q-1 | `statementCountGrowsOnlyPerBatchNotPerRow` | Hibernate prepared-statement counts (including request authentication) for a 500-row and a 5,000-row CSV export, after one warm-up: the difference is at most 18 (a page query and a count per extra batch) and the 5,000-row figure is under 40. |
| Q-2 | `fiveThousandProductsExportInBothFormatsUnderTheProductionSocketTimeout` | Prints, without asserting, wall time and size of the 5,000-Product CSV and XLSX exports (only durations and sizes are printed). |
| Q-3 | same method | The application's datasource URL matches `[?&]socketTimeout=3(&|$)`, the production value that `CatalogTestApi.start()` already keeps, and both 5,000-row exports succeed with 5,000 distinct ids. |

## Verification

2026-11-30, working changes over `00accb4`, cluster 55433: both tests passed. Recorded: statements 5 (500 rows) and 23 (5,000 rows); CSV 149 ms / 724,042 bytes; XLSX 313 ms / 484,808 bytes (local machine, informational, far under the 5 s E10 limit). Rerun after review changes: statements 5 and 23 (difference exactly 18, the bound); CSV 136 ms / 724,042 bytes; XLSX 333 ms / 484,823 bytes.
