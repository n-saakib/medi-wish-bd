# Ticket 21 E2E tests: catalog import

Ticket 21 adds the staff Import page (`/staff/products/import`) and the two multipart API routes `POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports`. The browser tests follow the Ticket 21 E2E test plan (`21-e2e-test-plan.md` in the ignored ticket-drafts folder) and run against the real test API and database through the shared harness ([`tests/browser/testApi.ts`](tests/browser/testApi.ts.md)). All data is synthetic and every name carries `token()`.

## Files

| File | What it covers |
| --- | --- |
| [`tests/browser/catalogImportFixtures.ts`](tests/browser/catalogImportFixtures.ts.md) | CSV and XLSX builders (template header, RFC 4180 quoting, inline/shared strings, formulas, hidden columns) and hazardous files (macro workbook, zip bomb, too many entries, duplicate entries, DOCTYPE, legacy XLS, PNG). Not a spec. |
| [`tests/catalogImportFixtures.test.ts`](tests/catalogImportFixtures.test.ts.md) | Unit checks of those builders (runs in `npm run test:unit`). |
| [`tests/browser/catalogImportSupport.ts`](tests/browser/catalogImportSupport.ts.md) | Routes, report and problem key lists, the four `IMPORT_*` messages, the page copy (`importCopy`), API helpers, database reads (`importCounts`, `catalogImportRow`) and the page locators (`importPage`). Not a spec. |
| [`tests/browser/catalogImportDatabase.spec.ts`](tests/browser/catalogImportDatabase.spec.ts.md) | E2E-21-13: the `catalog_imports` table, its checks and partial unique index (`@t21-T2`). |
| [`tests/browser/catalogImportApi.spec.ts`](tests/browser/catalogImportApi.spec.ts.md) | E2E-21-01 … 12 and 24: authorization, strict parts, CSV/XLSX previews, all-or-nothing problems, file refusals, Moderator price cells, formulas, retry/replay, stale rows and audit, hazards, parity with single edits, role changes (`@t21-T4`, `@t21-T6`). |
| [`tests/browser/catalogImportUi.spec.ts`](tests/browser/catalogImportUi.spec.ts.md) | E2E-21-14 … 23 and 25: the Import page (access and template, browser pre-checks, Moderator and Admin imports, problems table, file refusals, cross-ticket pricing and Discounts, "already imported", double click and lost response, keyboard and phone) (`@t21-T3`, `@t21-T5`, `@t21-T6`, `@t21-T7`). |
| [`tests/browser/catalogImportDemo.spec.ts`](tests/browser/catalogImportDemo.spec.ts.md) | E2E-21-26: the recorded eight-step demonstration (`@t21-demo`, Chrome only, runs only with `MEDI_WISH_DEMO_DIR`). |
| [`tests/browser/catalogExchange.spec.ts`](tests/browser/catalogExchange.spec.ts.md) | E2E-22-30 … 32 (with Ticket 22): an exported CSV or XLSX previews and applies with every row unchanged for an Admin and a Moderator, from the Products page Export dialog too; formula-like text is still refused. |

The page itself is covered without a browser by [`tests/CatalogImport.test.tsx`](tests/CatalogImport.test.tsx.md) and its client by [`tests/catalogImport.test.ts`](tests/catalogImport.test.ts.md).

## Page contract the browser tests rely on

One `main` with one `h1` "Import products"; the "Download template" link (`href="/catalog-import-template.csv"`, `download`); one hidden `input[type=file]` with `accept=".csv,.xlsx"`; the file button whose name contains "Choose a .csv or .xlsx file"; `.kpi` tiles with `.label`/`.value` (problems tile `is-alert`); the Moderator notice as the only `.alert-warn`; the problems `table` (Row / Product / Problem, Problem cell `{column}: {reason}`); errors in a focused `role="alert"`; "Checking the file…" in `role="status"`; the focused success message; "Try again" for status 0 or 503 with the same import id; the "Import" link (`btn btn-secondary`) in the Products heading.

## How to run

The harness starts the API jar on port 18115 and the frontend on port 3115; run one browser run per machine at a time. Build the backend jar first (`backend\target\medi-wish.jar`), have test cluster 55433 running, then from `frontend/`:

```powershell
$env:TEST_DB_HOST = '127.0.0.1'; $env:TEST_DB_PORT = '55433'; $env:PSQL = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
npm run test:browser -- --grep "@t21-T3"     # the Import page gate of sub-ticket T3
npm run test:browser -- --grep "@t21"        # every Ticket 21 case
$env:MEDI_WISH_DEMO_DIR = '<evidence folder>'
npm run test:browser -- --grep "@t21-demo"   # the recorded demonstration
```

The unit tests (`npm run test:unit`) need `TEST_DB_HOST`/`TEST_DB_PORT` set to a loopback test cluster for the existing guarded support tests, as before.

## Status

2026-12-01, uncommitted working tree on `00accb4` (branch `ticket-21-catalog-import`): the T3 page and client exist and `npm run verify` passes; the browser specs have not been run against them here. Results of browser runs are recorded in the ticket evidence.

Since Ticket 22.01 the exact report key list (`reportKeys`) includes `derivedCellsIgnored`, and `importCopy.derivedNotice` / `importPage().derivedNote` cover the Import page's derived-columns note. See [ticket-22.01-e2e.md](ticket-22.01-e2e.md).
