# Catalog import file fixtures

Source: [`../../../tests/browser/catalogImportFixtures.ts`](../../../tests/browser/catalogImportFixtures.ts)

Ticket 21's synthetic import files, built in code with no new dependency and no Playwright import, so the builders are unit-tested in [`tests/catalogHelpers.test.ts`](../catalogHelpers.test.ts.md).

- `importHeader` is the 15 template columns of plan §4.0.1 in template order; `ImportColumn` is their union. `ImportRow` holds cells by column name (string values), with extra keys allowed for custom headers such as `effectivePrice`. `row(values)` fills all 15 cells, blank when not given.
- `csv(rows, { header?, bom?, lineEnd? })` writes UTF-8 CSV with RFC 4180 quoting (fields with a comma, quote or line break are quoted, quotes doubled), CRLF by default, an optional BOM and an optional custom header for shuffled, mixed-case, missing, duplicate or extra columns. Cells map by the header used; a header name matches its template column without case or surrounding space.
- `xlsx(rows, options)` writes a minimal deflated zip (`node:zlib` `deflateRawSync` and `crc32`) with `[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels` and `xl/worksheets/sheet1.xml`, using inline strings. Options: `header`; `sharedStrings` (adds `xl/sharedStrings.xml`, its relationship and content type, and `t="s"` cells); `formula: { row, column, expression, cached }` (sheet row number, header row 1); `hiddenColumns`; `secondSheet` (rows of `sheet2.xml`); `numericCells` (number-like values written as numeric cells). Columns are lettered A, B, … in the order of the header used (`columnLetter`). Empty cells are omitted; a carriage return is written as `&#13;` so XML readers keep CRLF text exactly.
All names and values are synthetic; specs add `token()` to their own names.
