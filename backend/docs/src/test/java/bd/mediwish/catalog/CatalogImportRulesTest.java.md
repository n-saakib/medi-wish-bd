# `CatalogImportRulesTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogImportRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogImportRulesTest.java)

`CatalogImportRules` with synthetic rows and a mocked stored Product.

- Header: any order, case and padding, with or without derived columns. A missing, repeated, unknown or blank column, a value under no header and a header-only file are refused; a short data row has blank cells, and a cell left out inside a row stays missing.
- Create rows: one table of each problem on its column. Update rows: a known Product of its kind, once, with a version and `active`; an old version is stale only when something changes; blank optional cells clear fields.
- Prices: a Moderator's cells are never validated or applied and are counted only when they differ; an Admin's blank MRP clears it only with a price; activation needs a price.
- Formulas and error cells are reported once per column; a CSV text cell loses one leading `'`; problems come in column order with the name cut to 160.
- Derived export columns (U-I1 to U-I10): kept apart, never validated or read into a price, and compared by value with today's derived strings.
