# CatalogImportReport.java

Response value of a preview or apply: whether it was applied, the data-row count, created/updated/unchanged rows, rows whose price cells a Moderator filled and were ignored, the problem-row count and at most 100 `Problem` entries (`row`, `column`, `code`, `product` name cut to 160 characters).

Every report satisfies `created + updated + unchanged + problemRows == rows`, `rows >= 1` and `priceCellsIgnored <= rows`. On a report with problems the three outcome counts cover only the rows without problems. A replay returns the stored counts with `rows` equal to their sum, no problem rows and no problems.
