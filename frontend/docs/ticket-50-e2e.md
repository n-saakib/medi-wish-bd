# Ticket 50 E2E and higher-level tests

Report dated Orders, collections, Refunds and Net Collections. Worktree `worktrees\ticket-50-dated-reports`, branch `ticket-50-dated-reports`. **Status: the frontend unit, API and browser tests were written test-first on 2026-12-16; the frontend is now implemented and the unit cases pass; no browser or integration case has been run.**

**Authority.** Case content, ids, tags and commands are owned by the ticket's `50-e2e-test-plan.md`; the contract (route, body, errors, copy) by `50-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/50 - Report dated Orders, collections, Refunds and Net Collections/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are documented there.

## Cases and specs

| Case | Spec | Tags (all also `@t50`) | Proves |
| --- | --- | --- | --- |
| E2E-50-01 to 06 | [`reportsPages.spec.ts`](tests/browser/reportsPages.spec.ts.md) | `@t50-T5` | dated figures, presets, custom-range checks, Admin and Moderator, corrections, negative net |
| E2E-50-10 to 16 | [`reportsRegression.spec.ts`](tests/browser/reportsRegression.spec.ts.md) | `@t50-T6` | no inflation, refresh schedule, failures, overlap, authority, leaks, Dhaka dates |
| E2E-50-20 | [`reportsSmoke.spec.ts`](tests/browser/reportsSmoke.spec.ts.md) | `@t50-T7 @smoke` | smoke (Sanity) |
| E2E-50-21, 22 | [`reportsA11y.spec.ts`](tests/browser/reportsA11y.spec.ts.md) | `@t50-T7 @a11y @compat` | keyboard, announcements, focus, targets, layouts |
| E2E-50-30 | [`reportsDemo.spec.ts`](tests/browser/reportsDemo.spec.ts.md) | `@t50-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-50-01 to 03 | [`reports.integration.test.ts`](tests/reports.integration.test.ts.md) | Vitest `integration` | refusals, contract, read-only |
| U-50-F1 to F5 | [`reports.test.ts`](tests/reports.test.ts.md), [`ReportsView.test.tsx`](tests/ReportsView.test.tsx.md), [`reportsContract.test.ts`](tests/reportsContract.test.ts.md), [`reportsSupport.test.ts`](tests/reportsSupport.test.ts.md), [`StaffHome.test.ts`](tests/StaffHome.test.ts.md), [`catalog.test.ts`](tests/catalog.test.ts.md) | Vitest `unit` | client, view, fixture, helpers, staff link, money format |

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
npx vitest run --project unit tests/reports.test.ts tests/ReportsView.test.tsx tests/reportsContract.test.ts tests/reportsSupport.test.ts tests/StaffHome.test.ts tests/catalog.test.ts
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

**Test-first authoring check, 2026-12-16, `69e4aebe` plus uncommitted test files.** No browser spec and no integration case has run.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx tsc --noEmit -p .` | 4 errors, all the missing `src/lib/reports` and `src/reports/ReportsView` |
| `npm run lint` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit` | 3953 passed, 2 failed (the `StaffHome` Reports link); 3 suites do not load (missing modules) |
| `npx playwright test --list --grep @t50` | 40 tests in 5 files (Chrome and Edge) |
