# `CatalogExportServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportServiceTest.java)

`CatalogExportService` with a mocked repository and prices. Batches of 500 with the filters on every request, the context cleared after each, one business date for every price and the file name, no extra search after a last page, and an XLSX file with header and rows. A failed page or pricing read and an I/O failure on open or write leave no temporary file.
