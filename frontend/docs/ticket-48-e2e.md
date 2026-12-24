# Ticket 48 frontend tests

Monitor current fulfillment, review and refund work: the staff `/staff/dashboard` page and `GET /api/staff/work-queues`. Worktree `worktrees\ticket-48-work-monitoring`, branch `ticket-48-work-monitoring`. **Status: the tests were written test-first on 2026-12-19; the production modules now exist and the frontend unit tests pass. Playwright and the integration project are pending (not yet run).**

**Authority.** Case content, ids, tags and commands are owned by the ticket's `48-e2e-test-plan.md`; behavior, copy and names by `48-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/48 - Monitor current fulfillment, review and refund work/`). The backend tests are documented under the backend docs.

## Cases and specs

| Case | Spec | Tags (all also `@t48`) | Proves |
| --- | --- | --- | --- |
| E2E-48-01 | [`dashboard.spec.ts`](tests/browser/dashboard.spec.ts.md) | `@smoke @regression @security` | Orders change, both dashboards follow on the next 30 s read, a tile opens the same Orders, a reload agrees |
| E2E-48-21 | [`dashboard.spec.ts`](tests/browser/dashboard.spec.ts.md) | `@a11y` | every control by keyboard, failures and the denial announced, routine reads never move focus |
| E2E-48-22 | [`dashboard.spec.ts`](tests/browser/dashboard.spec.ts.md) | `@compat` | fits at 375, 768 and 1280 px and at 200 % text, also with the largest figures |
| N-48-01, 02 | [`reports.integration.test.ts`](tests/reports.integration.test.ts.md) | Vitest `integration` | the packaged answer through the client; the refusal is a row of [`refusals.integration.test.ts`](tests/refusals.integration.test.ts.md), the rest is `WorkQueueIT` |
| U-F1 | [`workQueues.test.ts`](tests/workQueues.test.ts.md) | Vitest `unit` | client, projection, contract examples |
| U-F2 | [`DashboardView.test.tsx`](tests/DashboardView.test.tsx.md) | Vitest `unit` | the view |
| U-F4, U-F5 | [`staffOrders.test.ts`](tests/staffOrders.test.ts.md), [`StaffOrderList.test.tsx`](tests/StaffOrderList.test.tsx.md), [`StaffHome.test.ts`](tests/StaffHome.test.ts.md), [`staffRoles.spec.ts`](tests/browser/staffRoles.spec.ts.md) | Vitest `unit`, `@cross-08-48` | drill-down parameter, `initialFilter`, Dashboard link |
| U-48-H1 | [`reportHelpers.test.ts`](tests/reportHelpers.test.ts.md) | Vitest `unit` | helper checks (passing) |

## Assumed production interface

`src/lib/workQueues.ts` exports `loadWorkQueues(session)`, `projectWorkQueues(value)` (`undefined` when invalid), `workQueuesRefreshMs` (30 000), `queueHref(queue)` (`null` for Out for delivery) and `ageParts(asOf, since)` (`{days, hours, minutes}`, whole units, never negative). `src/lib/staffOrders.ts` exports `staffOrderFilterParam(value)`. `src/dashboard/DashboardView.tsx` is the view; `StaffOrderList` takes an `initialFilter` prop. The Delivery load summary count is `totalPeople`. These names are the tests' assumptions where the plan does not pin them.

## Isolation rules

- The schema is shared, so figures are deltas of an API baseline read before the case's fixtures. Ages move by SQL (`ageOrder`, `olderThanAll`); the fake clock drives only the polling timers.
- Every read trigger is followed by `awaitDashboardSettled` (real time) before a `runFor` of 10 s or more; a remount under a paused clock needs `runFor(100)` and a settle.
- Every Order a case makes is closed in `finally` by `closeOutAll` (cancel, reject, deliver and record, or return, by status).
- No Tracking Number, id, name, mobile, address, username or password in a title, assertion message or log line.

## Deviations and open points

- `expectKeyboardOrder` does not count `summary`; E2E-48-21 has its own order check.
- Bucket-label tests live in `DashboardView.test.tsx` and the `bucketLabels` oracle, since no export is pinned.
- The StaffOrderList session-generation remount is approximated by an unmount and remount.
- `closeOut` status paths are not unit-tested (they need the database).

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/reportHelpers.test.ts
npx vitest run --project unit tests/workQueues.test.ts tests/DashboardView.test.tsx tests/staffOrders.test.ts tests/StaffOrderList.test.tsx tests/StaffHome.test.ts
npx playwright test --grep "@t48"
npx playwright test --grep "E2E-48-01"
```
