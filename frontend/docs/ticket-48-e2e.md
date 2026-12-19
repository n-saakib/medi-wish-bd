# Ticket 48 frontend tests

Monitor current fulfillment, review and refund work: the staff `/staff/dashboard` page and `GET /api/staff/work-queues`. Worktree `worktrees\ticket-48-work-monitoring`, branch `ticket-48-work-monitoring`. **Status: the tests were written test-first on 2026-12-19; the production modules now exist and the frontend unit tests pass. Playwright and the integration project are pending (not yet run).**

**Authority.** Case content, ids, tags and commands are owned by the ticket's `48-e2e-test-plan.md`; behavior, copy and names by `48-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/48 - Monitor current fulfillment, review and refund work/`). The backend tests are documented under the backend docs.

## Cases and specs

| Case | Spec | Tags (all also `@t48`) | Proves |
| --- | --- | --- | --- |
| E2E-48-01 to 06 | [`dashboardPages.spec.ts`](tests/browser/dashboardPages.spec.ts.md) | `@t48-T5` | two-role journey, drill-downs, failure and reload, server time in two zones, real timer, Delivery load |
| E2E-48-10 to 16 | [`dashboardRegression.spec.ts`](tests/browser/dashboardRegression.spec.ts.md) | `@t48-T6` | old Orders vs Reports, no profile access, schedule, failures, overlap, authority, privacy |
| E2E-48-20 | [`dashboardSmoke.spec.ts`](tests/browser/dashboardSmoke.spec.ts.md) | `@t48-T7 @smoke` | smoke (Sanity) |
| E2E-48-21, 22 | [`dashboardA11y.spec.ts`](tests/browser/dashboardA11y.spec.ts.md) | `@t48-T7 @a11y @compat` | keyboard, labels, announcements, focus, layouts, staff home spacing |
| E2E-48-30 | [`dashboardDemo.spec.ts`](tests/browser/dashboardDemo.spec.ts.md) | `@t48-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-48-01 to 03 | [`workQueues.integration.test.ts`](tests/workQueues.integration.test.ts.md) | Vitest `integration` | refusals, parity, read-only |
| U-F1 | [`workQueues.test.ts`](tests/workQueues.test.ts.md), [`workQueuesContract.test.ts`](tests/workQueuesContract.test.ts.md) | Vitest `unit` | client, projection, contract examples |
| U-F2 | [`DashboardView.test.tsx`](tests/DashboardView.test.tsx.md) | Vitest `unit` | the view |
| U-F4, U-F5 | [`staffOrders.test.ts`](tests/staffOrders.test.ts.md), [`StaffOrderList.test.tsx`](tests/StaffOrderList.test.tsx.md), [`StaffHome.test.ts`](tests/StaffHome.test.ts.md), [`staffRoles.spec.ts`](tests/browser/staffRoles.spec.ts.md) | Vitest `unit`, `@cross-08-48` | drill-down parameter, `initialFilter`, Dashboard link |
| U-48-H1 | [`dashboardSupport.test.ts`](tests/dashboardSupport.test.ts.md) | Vitest `unit` | helper checks (passing) |

## Assumed production interface

`src/lib/workQueues.ts` exports `loadWorkQueues(session)`, `projectWorkQueues(value)` (`undefined` when invalid), `workQueuesRefreshMs` (30 000), `queueHref(queue)` (`null` for Out for delivery) and `ageParts(asOf, since)` (`{days, hours, minutes}`, whole units, never negative). `src/lib/staffOrders.ts` exports `staffOrderFilterParam(value)`. `src/dashboard/DashboardView.tsx` is the view; `StaffOrderList` takes an `initialFilter` prop. The Delivery load summary count is `totalPeople`. These names are the tests' assumptions where the plan does not pin them.

## Isolation rules

- The schema is shared, so figures are deltas of an API baseline read before the case's fixtures. Ages move by SQL (`ageOrder`, `olderThanAll`); the fake clock drives only the polling timers.
- Every read trigger is followed by `awaitDashboardSettled` (real time) before a `runFor` of 10 s or more; a remount under a paused clock needs `runFor(100)` and a settle.
- Every Order a case makes is closed in `finally` by `closeOutAll` (cancel, reject, deliver and record, or return, by status).
- N-48-02 and N-48-03 use a quiet-window rule; a window that never goes quiet fails with an `ENVIRONMENT BLOCK` message and is never a pass.
- No Tracking Number, id, name, mobile, address, username or password in a title, assertion message or demo line.

## Deviations and open points

- `expectKeyboardOrder` does not count `summary`; E2E-48-21 has its own order check.
- Bucket-label tests live in `DashboardView.test.tsx` and the `bucketLabels` oracle, since no export is pinned.
- The StaffOrderList session-generation remount is approximated by an unmount and remount.
- `closeOut` status paths are not unit-tested (they need the database).

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/dashboardSupport.test.ts
npx vitest run --project unit tests/workQueues.test.ts tests/workQueuesContract.test.ts tests/DashboardView.test.tsx tests/staffOrders.test.ts tests/StaffOrderList.test.tsx tests/StaffHome.test.ts
npx playwright test --grep "@t48"
npx playwright test --grep "E2E-48-20"
```
