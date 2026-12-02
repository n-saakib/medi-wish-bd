# `tests/catalogImportFixtures.test.ts`

Unit checks for the Ticket 21 import file builders in [`tests/browser/catalogImportFixtures.ts`](browser/catalogImportFixtures.ts.md), so a red or green browser result can be trusted.

- CSV: the 15-column header and blank cells; RFC 4180 quoting of commas, quotes and line breaks; a BOM, another line end and a custom mixed-case header; `manyRows` and the `bigCsv` size.
- XLSX: the bytes start with `PK\x03\x04`; the entry names are exact; an independent central-directory reader inflates each entry with `node:zlib` `inflateRawSync` and checks its size and CRC-32; sheet1 cell text round-trips (including a CRLF written as `&#13;`), with inline strings by default, shared strings, a second sheet and numeric cells on request; a formula cell with its cached value; hidden columns; cells mapped by a custom header.
- Hazards: the macro content type and `xl/vbaProject.bin`; a zip bomb under 1 MiB that inflates to at least 40 MiB; exactly 300 entries; a duplicate `sheet1.xml`; a DOCTYPE entity used in a cell; the legacy XLS signature in 512 bytes; PNG bytes.

Run `npx vitest run --project unit tests/catalogImportFixtures.test.ts`. No backend or browser is needed.
