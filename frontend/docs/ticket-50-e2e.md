# Ticket 50 E2E and higher-level tests

Report dated Orders, collections, Refunds and Net Collections. Worktree `worktrees\ticket-50-dated-reports`, branch `ticket-50-dated-reports`. **Status: the frontend unit, API and browser tests were written test-first on 2026-12-16; the frontend is implemented and the unit, API and browser cases pass (see Verification).**

**Authority.** Case content, ids, tags and commands are owned by the ticket's `50-e2e-test-plan.md`; the contract (route, body, errors, copy) by `50-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/50 - Report dated Orders, collections, Refunds and Net Collections/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are documented there.

## Cases and specs

| Case | Spec | Tags (all also `@t50`) | Proves |
| --- | --- | --- | --- |
| E2E-50-01 to 06 | [`reportsPages.spec.ts`](tests/browser/reportsPages.spec.ts.md) | `@t50-T5` | dated figures, presets, custom-range checks, Admin and Moderator, corrections, negative net |
| E2E-50-10 to 16 | [`reportsRegression.spec.ts`](tests/browser/reportsRegression.spec.ts.md) | `@t50-T6` | no inflation, refresh schedule, failures, overlap, authority, leaks, Dhaka dates |
| E2E-50-20 | [`reportsSmoke.spec.ts`](tests/browser/reportsSmoke.spec.ts.md) | `@t50-T7 @smoke` | smoke (Sanity) |
| E2E-50-21, 22 | [`reportsA11y.spec.ts`](tests/browser/reportsA11y.spec.ts.md) | `@t50-T7 @a11y @compat` | keyboard, announcements, focus, targets, layouts |
| E2E-50-30 | [`reportsDemo.spec.ts`](tests/browser/reportsDemo.spec.ts.md) | `@t50-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-50-01 to 03 | [`reports.integration.test.ts`](tests/reports.integration.test.ts.md) | Vitest `integration` | every period through the client and the reversed range; roles and query shapes are `RouteAccessIT` and `ReportPeriodTest` |
| U-50-F1 to F5 | [`reports.test.ts`](tests/reports.test.ts.md), [`ReportsView.test.tsx`](tests/ReportsView.test.tsx.md), [`reportHelpers.test.ts`](tests/reportHelpers.test.ts.md), [`StaffHome.test.ts`](tests/StaffHome.test.ts.md), [`catalog.test.ts`](tests/catalog.test.ts.md) | Vitest `unit` | client, view, fixture, helpers, staff link, money format |

## Assumed production interface

The tests expect `src/lib/reports.ts` to export `loadReportSummary(session, query)`, `projectReportSummary(value)` (`undefined` when invalid), `reportQueryString` (without `?`), `reportRefreshMs` (240 000), `customRangeProblem(from, to, today)` (`choose`, `order`, `future`, `length` or `null`), `refreshDelay(lastStart, now, interval)` and `formatSignedTaka(amount, symbol)`; an echo mismatch throws `ApiError('INVALID_RESPONSE', 200)`. The view is `src/reports/ReportsView.tsx`, with date inputs labelled From and To and errors linked by `aria-describedby`.

## Isolation rules

- The schema is shared, so figures are asserted as deltas, or as absolutes only on days that `emptyReportDays` found at zero. Past dates are set with `shiftOrderTo` and `moveDeliveredTo` on the run's own schema.
- Cases that depend on "today" fail with a rerun message when Asia/Dhaka midnight passes.
- Under a controlled clock, a read is awaited in real time before the clock runs 10 s or more.
- No Tracking Number, id, name, mobile, address, password or amount in a title, assertion message or demo line.

## Running (focused, from `frontend`)

```powershell
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55432'
npx vitest run --project unit tests/reports.test.ts tests/ReportsView.test.tsx tests/reportsSupport.test.ts tests/StaffHome.test.ts tests/catalog.test.ts
npx playwright test --project=chrome --grep "@t50-T5"
npx playwright test --grep "@t50"
```

N-50 runs under the harness command in [`browser/testApi.ts`](tests/browser/testApi.ts.md#running-the-other-live-checks).

## Sanity (post-merge into `dev`)

E2E-50-20 (Chrome and Edge), N-50-01 and `npm run probe`.

## Deviations while writing the tests

Recorded 2026-12-16:

- E2E-50-05: the correcting staff member acts through an API session, not a second browser context.
- E2E-50-15 also searches the grouped and Taka display forms of the figures.
- E2E-50-22 emulates text zoom with a 200 % root font size.
- `countReportReads` takes captured entries, not a page; the request counter takes a target; `emptyReportDays` accepts any reader; `reportApi.read` also checks `no-store` and the request id; `reportsSupport.ts` has page-flow helpers beyond the plan.

## Verification

**Implemented feature, 2026-12-16, `ef139c4f` plus the two browser spec fixes below.** PostgreSQL 18 on 55433, `TEST_DB_HOST=127.0.0.1`.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx playwright test --project=chrome --project=msedge "reports[A-Z]"` | 38 passed, 2 skipped (E2E-50-30 on each browser; no `MEDI_WISH_DEMO_DIR`) |
| `npx vitest run --project integration tests/reports.integration.test.ts` under the `startTestApi` harness (the file as it was before Ticket 70) | 6 passed |
| `npm run lint`, `npx tsc --noEmit -p .` | clean |

Recorded by the ticket session at `ef139c4f` and not rerun with the spec fixes: frontend unit 4087 of 4087, Node tests 13 of 13, browser tags of the affected earlier tickets 52 passed and 10 skipped.

The first browser run found three test defects, all fixed without relaxing an assertion: E2E-50-01 and 06 gave `approvedRefund` the placement's `placedAt` after `shiftOrderTo` had moved it; E2E-50-01 then opened the collected, approved Order while expecting `NOT_COLLECTED` (it now states the collected payment and approval); E2E-50-11 did not advance the paused clock for the 0 ms read on returning to the tab (the no-request-while-hidden assertion still precedes it). No product code changed.

**Test-first authoring check, 2026-12-16, `69e4aebe` plus uncommitted test files.** No browser spec and no integration case had run.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx tsc --noEmit -p .` | 4 errors, all the missing `src/lib/reports` and `src/reports/ReportsView` |
| `npm run lint` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit` | 3953 passed, 2 failed (the `StaffHome` Reports link); 3 suites do not load (missing modules) |
| `npx playwright test --list --grep @t50` | 40 tests in 5 files (Chrome and Edge) |

## In-app walk-through, date-input fix and post-merge sanity, 2026-12-16

- **Run at `ef139c4f`, before the spec fixes:** Playwright `reports[A-Z]`, `staffRoles` and `privacy` 152 passed, 6 failed (the three test defects above, on two browsers), 2 skipped (demo); `@t36|@t42` 52 passed, 10 skipped. Only the `reports` specs and N-50 were rerun after the fixes.
- **In-app browser walk-through (`e05a6b4c`, synthetic data on a throwaway schema of cluster 55433, ports 18815/3815):** no functional defect. Moderator and Admin reach Reports from staff home; a Customer lands on `/account` with no report read; Today, 7 days, 30 days and a custom range matched the API-made Orders, collections and Refund, including a negative net; Refresh by keyboard kept focus and moved "Data as of"; reversed, over-366-day and future ranges showed their errors and kept the totals; no identifier, link or table on the page. Low, cosmetic: the date inputs were stretched and Show shared the To row at 375 px (fixed below); the staff home link buttons are spread unevenly (not checked whether it predates Ticket 50). Not checked there: dark mode (the app has no dark styles), screen reader, the 240 s auto refresh, loading, failure, `400` and `403` states, empty dates, DeliveryPerson, Edge.
- **Date-input layout fix (`0b5dc15d`, `globals.css` and `ReportsView.tsx`):** `ReportsView.test.tsx` 42 of 42, lint and typecheck clean, `reportsA11y.spec.ts` 4 of 4 (Chrome and Edge). The full unit and browser sets were not rerun after it.
- **Post-merge sanity on `dev` `e856719c`** (default ports 18115/3115): jar rebuilt (SHA-256 `7180F7902C7161CFFF52360A1E6C0E965A92A45CD8DAA6FB7A4F6DAAE0817F1C`); `npx playwright test --grep "E2E-50-20"` 2 passed (Chrome, Edge); N-50-01 2 passed (both halves; 4 other cases filtered out); `npm run probe` `{"liveness":"up","readiness":"up"}`.
- **Not run:** E2E-50-30 (demo, needs `MEDI_WISH_DEMO_DIR`); the full IT suite and the full cumulative browser suite (focused suites only, per the owner's loop rule).
