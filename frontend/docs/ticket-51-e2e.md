# Ticket 51 report CSV export: frontend acceptance tests

Status: implemented and run on 2026-12-20 (revision `fb0d66b1`). Results are under Running.

Authority: the plans `51-e2e-test-plan.md` and `51-implementation-plan.md` under `.scratch/launch-reconciliation/ticket-drafts/`. The backend half (`ReportTestApi` and the integration tests) is documented under `backend/docs`.

## Cases and specs

| Case | Spec or test | Tags |
| --- | --- | --- |
| N-51-01, N-51-02 | [`reports.integration.test.ts`](tests/reports.integration.test.ts.md) | `@cross-34-51` |
| U-51-F5 helper units | [`reportHelpers.test.ts`](tests/reportHelpers.test.ts.md) | |
| E2E-51-01 | [`reports.spec.ts`](tests/browser/reports.spec.ts.md) | `@t51 @smoke @regression` |
| E2E-51-14 (Chrome) | [`reports.spec.ts`](tests/browser/reports.spec.ts.md) | `@t50 @t51 @security` |
| E2E-51-21 (with E2E-50-21) | [`reports.spec.ts`](tests/browser/reports.spec.ts.md) | `@t50 @t51 @a11y` |

Ticket 71 merged the earlier report specs into `reports.spec.ts`; the layout checks of E2E-51-21 are in E2E-50-22. The other E2E-51 cases are proved by backend and component tests.

Ticket 50 test edit: `reportCopy.absent` in [`reportsSupport.ts`](tests/browser/reportsSupport.ts.md) no longer lists **Download CSV**. The `ReportsView.test.tsx` counts belong to production sub-ticket T3.

## Assumed production interface

- Route `GET /api/staff/reports/summary/export` with the summary's query; `text/csv; charset=UTF-8`, an `attachment` named `medi-wish-report-YYYYMMDD-YYYYMMDD.csv`, `no-store`, `nosniff`, a request id, under 1 KB; a UTF-8 BOM, CRLF records, the 11-column header and exactly one data row; errors are the bounded JSON envelope.
- **Download CSV** in the Reports page head, right of Refresh, disabled until totals are shown and while a download runs (`aria-busy`); it exports the applied range; a failure shows a danger `role="alert"` with the copy "Couldn't download the CSV. Try again." and moves focus to it.
- `downloadReportCsv` in `src/lib/reports.ts` (implemented). N-51 in `tests/reports.integration.test.ts` reads the file through it and checks the headers on the answer the client received. The acceptance run against the real API is recorded by the test runner.

## Isolation and rules

One schema is shared by every run, so cases assert deltas of the API figures. A click is one logical export (a status other than `401`), at most two physical requests and one download. Download outcomes are asserted only through `reportUi.downloadAlert`. No Tracking Number, id, password, recipient, amount or reference is written to a title or message.

## Running

Run on 2026-12-20, revisions `257d08aa` then `fb0d66b1` (four test baselines fixed). Results: the then `reports` integration file 9 of 9 under the harness; `@t51` on chrome and msedge 18 passed, 2 skipped (E2E-51-30 demo, needs `MEDI_WISH_DEMO_DIR`); the `@t50 @t22 @t44 @t49` guards passed in full; the `@t47` and `@t48` guards had failures recorded in `51-deferred-work.md`. Commands:

```powershell
npx vitest run --project unit tests/reportHelpers.test.ts tests/reports.test.ts
npx playwright test --grep "@t51" --project chrome
npx playwright test --grep "@t51" --project msedge
```

Checked without a server on 2026-12-20: `npx tsc --noEmit`, ESLint on the changed files and `reportsSupport.test.ts` with `reportsContract.test.ts` (103 tests) pass; `npx playwright test --list --grep "@t51"` lists the 10 browser cases on both projects.
