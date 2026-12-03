# CsvSheetReader.java

Reads a CSV upload into an `ImportSheet`. A zip signature or invalid UTF-8 is refused, a leading BOM is removed, and FastCSV reads with strict field counts, no unclosed quote and a 64 KiB field buffer. Blank lines are skipped but still counted, so problem row numbers match the file. More than 1,000 data rows is `ImportTooManyRowsException`; any other parse failure is `InvalidImportFileException`.
