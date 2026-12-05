# CatalogImportReport.java

Response value of a preview or apply: whether it was applied, the data-row count, created/updated/unchanged rows, rows whose price cells a Moderator filled and were ignored, `derivedCellsIgnored`, the problem-row count and at most 100 `Problem` entries (`row`, `column`, `code`, `product` name cut to 160 characters). The JSON has these nine keys in that order.

`derivedCellsIgnored` counts the rows whose derived export cells (`derived.*` columns) differ from the values the export would write for the stored Product today; those cells are never imported. A file without derived columns counts 0. Because the baseline is today's price, a row nobody edited also counts once its Discount has started or ended since the export (accepted limitation).

Every report satisfies `created + updated + unchanged + problemRows == rows`, `rows >= 1`, `priceCellsIgnored <= rows` and `derivedCellsIgnored <= rows`. On a report with problems the three outcome counts cover only the rows without problems; `derivedCellsIgnored` still covers every row. A replay returns the stored counts with `rows` equal to their sum, no problem rows and no problems.
