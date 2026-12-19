# `tests/reportsContract.test.ts`

Source: [`tests/reportsContract.test.ts`](../../tests/reportsContract.test.ts)

## Purpose

Checks the examples in [`fixtures/reportsContract.json`](fixtures/reportsContract.json.md) against the planned production client: every request example maps to its query string, every success body is accepted by the projection unchanged, malformed variants are refused and the negative net stays a signed string.

Written test-first on 2026-12-16; passes with `src/lib/reports.ts`.

Ticket 51 U-51-F3: the `export.csv` example starts with the BOM, uses CRLF only and ends after the one data row; it parses with the strict reader to the C3 header and one row that the summary projection accepts (`isNet` included); `export.fileName` matches the client pattern; `errors.internal` is the bounded envelope.
