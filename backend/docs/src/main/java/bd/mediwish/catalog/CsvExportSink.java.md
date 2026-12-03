# `CsvExportSink.java`

FastCSV writer for the CSV export. The constructor writes the UTF-8 byte-order mark `EF BB BF` (Excel needs it to read Bengali text), then builds a `CsvWriter` over a UTF-8 `OutputStreamWriter` with comma separator, default RFC 4180 quoting and CRLF line endings. `row` applies `CatalogExportRows.guard` to the eight `TEXT_COLUMNS` and leaves id, kind, booleans, money and version unchanged. Commas, quotes and embedded line breaks are quoted by FastCSV. `close` flushes and closes the stream.
