# `CatalogExportFormat.java`

Package-private enum of the two catalog export formats: `CSV` (`csv`, `text/csv; charset=UTF-8`) and `XLSX` (`xlsx`, the OOXML spreadsheet type). `parse` accepts exactly the lower-case `csv` or `xlsx`; `null`, empty, upper-case, padded or other values throw `InvalidCatalogException("format")`, which the shared handler returns as `400 INVALID_REQUEST`. No new error code exists for an unknown format.

`extension()` names the download and temporary file; `contentType()` is the response `Content-Type`.
