# `ReportCsvTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportCsvTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportCsvTest.java)

Ticket 51 U-B1 to U-B4, read back with FastCSV. Layout: BOM, CRLF, the 11-column header and exactly one data row. Values: a negative Net, zeros and large amounts are written as given, never guarded or reformatted. Quoting: hostile strings (`=HYPERLINK`, `+1`, `-1+1`, `@SUM`, tab, CR, full-width `＝`, commas, quotes, line breaks) round-trip as one cell each through `writeRecords`. Cell safety: crafted text in `period` or `timezone`, malformed money (`=1+1`, `1,040.00`, signs, 12 digits, a trailing newline, non-ASCII digits), `-0.00` Net and a negative count throw `IllegalStateException` without the value in the message. Times: `generatedAt` and `dataAsOf` come from distinct instants, are Dhaka whole seconds whatever the JVM zone, and keep `:00` seconds. File name from the resolved dates.
