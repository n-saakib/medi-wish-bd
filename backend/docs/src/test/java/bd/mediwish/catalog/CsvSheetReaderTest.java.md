# `CsvSheetReaderTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CsvSheetReaderTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CsvSheetReaderTest.java)

CSV reading: cells and sheet row numbers (formula-like text stays text; a byte order mark changes nothing), quoted commas, line breaks and a 4,000-character field, blank lines that still count as rows, and the 1,000-row limit. Invalid UTF-8, an unclosed quote, a wrong field count, a 70,000-character field and zip content are refused.
