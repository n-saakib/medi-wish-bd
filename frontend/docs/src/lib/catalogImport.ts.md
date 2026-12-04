# `src/lib/catalogImport.ts`

Source: [`src/lib/catalogImport.ts`](../../../src/lib/catalogImport.ts)

The Ticket 21 catalog import client and its response boundary (plan §4.0.3).

- `templateColumns`: the 15 template columns in template order (the same header as [`public/catalog-import-template.csv`](../../public/catalog-import-template.csv.md)).
- `precheckImportFile(file)`: `'wrongType'` unless the name ends in `.csv` or `.xlsx` (any case; `.xlsm`, `.xls` and other names are refused), `'empty'` for 0 bytes, `'tooLarge'` above 3,145,728 bytes (the global multipart limit), otherwise `null`. The server still decides by content.
- `projectImportReport(value)`: strict projection of a report. Counts are whole numbers 0–1,000; `applied` is a boolean; at most 100 problems, in row order; a problem's `row` is 2–1,001, its `column` a template column or `null`, its `code` one of the 11 problem codes, its `product` `null` or 1–160 characters. `problemRows` is 0 exactly when `problems` is empty, an applied report has none, `rows` is at least 1, `created + updated + unchanged + problemRows` equals `rows` (every row has one outcome), and `priceCellsIgnored` and `derivedCellsIgnored` are each at most `rows`. `derivedCellsIgnored` (Ticket 22.01) is required: the number of rows whose `derived.*` cells differ from today's values and were ignored; a missing, text, fractional, negative or boolean value refuses the report. Unknown fields are dropped; anything else is refused.
- `createCatalogImportClient(session)`: `preview(file)` posts `FormData` with one `file` part to `/api/staff/catalog-imports/preview`; `apply(id, file)` posts `id` then `file` to `/api/staff/catalog-imports`. Both go through `authenticatedFetch` (token renewal, 10-second timeout) and never set `Content-Type`, so the browser writes the multipart boundary. Only `200` with a valid report succeeds; an error response becomes the bounded `ApiError` (code and status only), any other status or body is `INVALID_RESPONSE`. The body is read with a 256 KiB bound, because 100 problems with 160-character names exceed the 16 KiB default of `readJsonResponse`.

Money cells never pass through this module: the report carries only counts and problem codes.
