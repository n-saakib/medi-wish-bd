# Ticket 51 report CSV export: frontend acceptance tests

Status: implemented and run on 2026-12-20 (revision `fb0d66b1`). Results are under Running.

Authority: the plans `51-e2e-test-plan.md` and `51-implementation-plan.md` under `.scratch/launch-reconciliation/ticket-drafts/`. The backend half (`ReportTestApi` and the integration tests) is documented under `backend/docs`.

## Cases and specs

| Case | Spec or test | Tags |
| --- | --- | --- |
| N-51-01, N-51-02 | [`reports.integration.test.ts`](tests/reports.integration.test.ts.md) | `@cross-34-51` |
| U-51-F5 helper units | [`reportsSupport.test.ts`](tests/reportsSupport.test.ts.md) | |
| E2E-51-01, 03, 05 | [`reportsCsv.spec.ts`](tests/browser/reportsCsv.spec.ts.md) | `@t51 @t51-T5` |
| E2E-51-10, 11, 12, 14 | [`reportsCsv.spec.ts`](tests/browser/reportsCsv.spec.ts.md) | `@t51 @t51-T6` |
| E2E-51-20 | [`reportsSmoke.spec.ts`](tests/browser/reportsSmoke.spec.ts.md) | `@t51 @t51-T7 @smoke` |
| E2E-51-21 | [`reportsA11y.spec.ts`](tests/browser/reportsA11y.spec.ts.md) | `@t51 @t51-T7 @a11y` |
| E2E-51-30 | [`reportsDemo.spec.ts`](tests/browser/reportsDemo.spec.ts.md) | `@t51 @t51-T8` |

Existing Ticket 50 test edits (tag `@cross-50-51`): E2E-50-04 in [`reportsPages.spec.ts`](tests/browser/reportsPages.spec.ts.md) allows the **Download CSV** control label; `reportCopy.absent` in [`reportsSupport.ts`](tests/browser/reportsSupport.ts.md) no longer lists it. The `ReportsView.test.tsx` counts belong to production sub-ticket T3.

## Assumed production interface

- Route `GET /api/staff/reports/summary/export` with the summary's query; `text/csv; charset=UTF-8`, an `attachment` named `medi-wish-report-YYYYMMDD-YYYYMMDD.csv`, `no-store`, `nosniff`, a request id, under 1 KB; a UTF-8 BOM, CRLF records, the 11-column header and exactly one data row; errors are the bounded JSON envelope.
- **Download CSV** in the Reports page head, right of Refresh, disabled until totals are shown and while a download runs (`aria-busy`); it exports the applied range; a failure shows a danger `role="alert"` with the copy "Couldn't download the CSV. Try again." and moves focus to it.
- `downloadReportCsv` in `src/lib/reports.ts` (implemented). N-51 in `tests/reports.integration.test.ts` now reads the file through it (same file name and figures as the raw fetch); the local `exportCsv` fetch stays only for headers, the unauthenticated leg and raw methods. The acceptance run against the real API is recorded by the test runner.

## Isolation and rules

One schema is shared by every run, so cases assert deltas of the API figures. A click is one logical export (a status other than `401`), at most two physical requests and one download. Download outcomes are asserted only through `reportUi.downloadAlert`. No Tracking Number, id, password, recipient, amount or reference is written to a title or message.

## Running

Run on 2026-12-20, revisions `257d08aa` then `fb0d66b1` (four test baselines fixed). Results: `reports.integration.test.ts` 9 of 9 under the harness; `@t51` on chrome and msedge 18 passed, 2 skipped (E2E-51-30 demo, needs `MEDI_WISH_DEMO_DIR`); the `@t50 @t22 @t44 @t49` guards passed in full; the `@t47` and `@t48` guards had failures recorded in `51-deferred-work.md`. Commands:

```powershell
npx vitest run --project unit tests/reportsSupport.test.ts tests/reportsContract.test.ts
npx playwright test --grep "@t51" --project chrome
npx playwright test --grep "@t51" --project msedge
```

Checked without a server on 2026-12-20: `npx tsc --noEmit`, ESLint on the changed files and `reportsSupport.test.ts` with `reportsContract.test.ts` (103 tests) pass; `npx playwright test --list --grep "@t51"` lists the 10 browser cases on both projects.
