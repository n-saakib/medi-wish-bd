# `CsvExportSinkTest.java`

Unit test of `CsvExportSink`, writing to memory and reading back with FastCSV. U-C1: BOM `EF BB BF` and CRLF-only line endings. U-C2: comma, quote and CRLF values each read back as one cell. U-C3 and U-C4: a 15-column row whose every cell is `=x<column>` reads back with one leading `'` in exactly the `CatalogExportRows.TEXT_COLUMNS` and unchanged in every typed column; `=HYPERLINK(...)` in the name column also reads back with one leading `'`. U-C5: Bengali text round-trips.

Verified 2026-11-30 on working changes over `00accb4`: `.\mvnw.cmd -o test`, with the ticket `pom.xml` and no dependency pins, passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips); focused catalog integration `CatalogRegressionIT,StaffCatalogIT` passed 8 tests with the export service in the application context before the review fixes.
