# `CatalogExportFormatTest.java`

Unit test of `CatalogExportFormat`: `csv` and `xlsx` parse with their extensions and content types; `null`, empty, `CSV`, `pdf` and `csv ` throw `InvalidCatalogException`.

Verified 2026-11-30 on working changes over `00accb4`: `.\mvnw.cmd -o test`, with the ticket `pom.xml` and no dependency pins, passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips); focused catalog integration `CatalogRegressionIT,StaffCatalogIT` passed 8 tests with the export service in the application context before the review fixes.
