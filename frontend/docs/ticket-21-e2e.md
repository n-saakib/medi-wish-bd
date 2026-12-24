# Ticket 21 E2E tests: catalog import

Ticket 21 adds the staff Import page (`/staff/products/import`) and the two multipart API routes `POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports`. The browser tests follow the Ticket 21 E2E test plan (`21-e2e-test-plan.md` in the ignored ticket-drafts folder) and run against the real test API and database through the shared harness ([`tests/browser/testApi.ts`](tests/browser/testApi.ts.md)). All data is synthetic and every name carries `token()`.

## Files

| File | What it covers |
| --- | --- |
| [`tests/browser/catalogImportFixtures.ts`](tests/browser/catalogImportFixtures.ts.md) | CSV and XLSX builders (template header, RFC 4180 quoting, inline/shared strings, formulas, hidden columns, a second sheet). Not a spec. |
| [`tests/catalogHelpers.test.ts`](tests/catalogHelpers.test.ts.md) | Unit checks of those builders (runs in `npm run test:unit`). |
| [`tests/browser/catalogImportSupport.ts`](tests/browser/catalogImportSupport.ts.md) | Routes, report and problem key lists, the page copy (`importCopy`), API helpers, database reads (`importCounts`, `catalogImportRow`) and the page locators (`importPage`). Not a spec. |
| [`tests/browser/catalogExchange.spec.ts`](tests/browser/catalogExchange.spec.ts.md) | E2E-21-16 (`@smoke`), 18 and 23 (Chrome only), 25: a Moderator's import, problems then the corrected file, a double click and lost response, keyboard and phone (`@t21`). E2E-2201-23: an exported file imports unchanged (`@t21 @t22`). |
| [`tests/browser/catalogAdmin.spec.ts`](tests/browser/catalogAdmin.spec.ts.md) | E2E-21-14: only staff reach the Import page (`@t21`, Chrome only). |

Ticket 71 merged the import browser specs into these two and removed the demo. API rules, file refusals and hazards, and database constraints are backend tests.

The page itself is covered without a browser by [`tests/CatalogImport.test.tsx`](tests/CatalogImport.test.tsx.md) and its client by [`tests/catalogImport.test.ts`](tests/catalogImport.test.ts.md).

## Page contract the browser tests rely on

One `main` with one `h1` "Import products"; the "Download template" link (`href="/catalog-import-template.csv"`, `download`); one hidden `input[type=file]` with `accept=".csv,.xlsx"`; the file button whose name contains "Choose a .csv or .xlsx file"; `.kpi` tiles with `.label`/`.value` (problems tile `is-alert`); the Moderator notice as the only `.alert-warn`; the problems `table` (Row / Product / Problem, Problem cell `{column}: {reason}`); errors in a focused `role="alert"`; "Checking the file…" in `role="status"`; the focused success message; "Try again" for status 0 or 503 with the same import id; the "Import" link (`btn btn-secondary`) in the Products heading.

## How to run

The harness starts the API jar on port 18115 and the frontend on port 3115; run one browser run per machine at a time. Build the backend jar first (`backend\target\medi-wish.jar`), have test cluster 55433 running, then from `frontend/`:

```powershell
$env:TEST_DB_HOST = '127.0.0.1'; $env:TEST_DB_PORT = '55433'; $env:PSQL = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
npm run test:browser -- --grep "@t21"        # every Ticket 21 case
```

## Status

2026-12-01, uncommitted working tree on `00accb4` (branch `ticket-21-catalog-import`): the T3 page and client exist and `npm run verify` passes; the browser specs have not been run against them here. Results of browser runs are recorded in the ticket evidence.

Since Ticket 22.01 the exact report key list (`reportKeys`) includes `derivedCellsIgnored`, and `importCopy.derivedNotice` / `importPage().derivedNote` cover the Import page's derived-columns note. See [ticket-22.01-e2e.md](ticket-22.01-e2e.md).
