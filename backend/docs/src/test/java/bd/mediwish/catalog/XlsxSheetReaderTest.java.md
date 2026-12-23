# `XlsxSheetReaderTest.java`

Source: [`src/test/java/bd/mediwish/catalog/XlsxSheetReaderTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/XlsxSheetReaderTest.java)

XLSX reading: shared and inline strings, numbers and booleans as plain text (more than 30 integer or decimal digits is an error cell), formula and error cells flagged, hidden content, first sheet only, row numbers, the 64-cell and 1,000-row limits, stored as well as deflated entries, and a workbook written by the export (ZIP64 data descriptors). Every hazard in `hazards()` is refused, as are foreign files and tampered archives, including damaged, unsupported or encrypted entries in a part the workbook never reads.
