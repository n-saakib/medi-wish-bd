# `CatalogExportSink.java`

Package-private `Closeable` writer of text rows for one export format. `row(cells)` writes one record; `close()` finishes the file and closes the underlying stream. `open(format, out)` returns `CsvExportSink` or `XlsxExportSink`; it declares `IOException` because the CSV sink writes its byte-order mark when opened. The header row is written by the caller as an ordinary row.
