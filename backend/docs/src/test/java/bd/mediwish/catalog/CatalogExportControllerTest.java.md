# `CatalogExportControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExportControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExportControllerTest.java)

The catalog download route with a mocked export service. CSV and XLSX stream the service's file with the exact type, name, length and safety headers and delete it; the file is deleted after a later failure too. Bad parameters, including a format that is not exactly `csv` or `xlsx`, are refused before the service; non-staff roles are denied before validation; the list filters are passed through; a database failure is a bounded error without a file.
