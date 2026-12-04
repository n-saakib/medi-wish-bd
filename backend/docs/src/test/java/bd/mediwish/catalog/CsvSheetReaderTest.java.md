# CsvSheetReaderTest.java

Unit tests of CSV reading: BOM, quoting, blank-line row numbers, strict field counts, unclosed quotes (including one in the last field of the last row), invalid UTF-8, zip content, the 70,000-character field refused by the 64 KiB buffer, and the 1,000-row limit. V4 (Ticket 22.01): a 20-column export CSV is read whole, its template cells parse as a 15-column file's, and its derived cells stay apart (`90.00`, `PRODUCT`, `PERCENTAGE`, `10`, `10.00`).
