# `ReportCsvTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportCsvTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportCsvTest.java)

Ticket 51 U-B1 to U-B4, read back with FastCSV. Layout: BOM, CRLF, the 11-column header, exactly one data row and the file name from the dates. Values: a negative Net, zeros and large amounts are written as given. Quoting: hostile strings round-trip as one cell each through `writeRecords`. Cell safety: crafted text in `period` or `timezone`, malformed money in any of the three money columns, `-0.00` or a signed Net and a negative count throw `IllegalStateException` without the value in the message (number cells name their column). Times: `generatedAt` and `dataAsOf` are Dhaka whole seconds whatever the JVM zone and keep `:00`. 6 tests.
