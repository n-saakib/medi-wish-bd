# `tests/catalogImport.test.ts`

Unit tests for [`src/lib/catalogImport.ts`](../src/lib/catalogImport.ts.md) (Ticket 21, plan T3).

- Pre-check: `.csv`/`.xlsx` in any case pass; `.xlsm`, `.xls`, `.pdf` and other names are refused; 0 bytes is `empty`; 3,145,728 bytes pass and 3,145,729 are `tooLarge`. The template column order.
- Projection: the §4.0.3 example (unknown fields dropped) and a replayed report pass; a negative, fractional or over-1,000 count, a non-boolean or problem-carrying `applied`, `problemRows` without problems, an unknown code or column, a row below 2, a 161-character product, problems out of row order and 101 problems are refused. Ticket 22.01 (U-F1): `derivedCellsIgnored` of 0, 3 and `rows` (128) is kept; a missing, text, fractional, negative or boolean count, or one above `rows`, is refused. The example and the replayed report carry the field.
- Client: exact paths, `POST`, `FormData` with `file` (and `id` first for apply), no `Content-Type`; a report of 100 problems with 160-character Bengali names (over 16 KiB) is read; a body over 256 KiB is `INVALID_RESPONSE`; an API error passes through as `ApiError` with its code and status; 201/204 and a malformed report are `INVALID_RESPONSE`.

Run `npx vitest run --project unit tests/catalogImport.test.ts`.
