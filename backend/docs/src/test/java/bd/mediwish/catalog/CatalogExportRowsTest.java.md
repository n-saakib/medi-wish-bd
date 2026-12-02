# `CatalogExportRowsTest.java`

Unit test of the exchange schema with mocked `Product` and `Category` (the entity has no public constructor). U-R1: the 15 headers in order. U-R2: a full medicine maps to the exact cells with `11.50` and `100.00` kept. U-R3: an unpriced equipment Product writes empty cells, never `null`. U-R4: each formula trigger (ASCII, control and full-width characters, and `'`) gains exactly one `'`, while `a=1`, `10-20`, empty, leading-space and plain text are unchanged. U-R5: `TEXT_COLUMNS` are exactly the eight free-text columns.

Verified 2026-11-30 on working changes over `00accb4`: `.\mvnw.cmd -o test`, with the ticket `pom.xml` and no dependency pins, passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips); focused catalog integration `CatalogRegressionIT,StaffCatalogIT` passed 8 tests with the export service in the application context before the review fixes.
