# Ticket 16 E2E development contract

Discount implementation and local verification completed on 2026-10-13 in `ticket-16-discounts`, based on `7555e2d`. The 2026-10-11 preparation below is historical. Commit/revision mapping, merge, push and deployment are separate.

## Accepted behavior

Only an MFA-verified Admin lists, creates, edits or ends Discounts. Product and current-Category targets support whole percentages 1–99 and positive flat BDT amounts. Calendar dates use Asia/Dhaka; start and optional end dates are inclusive. Percentage **savings**, calculated from the stored selling price, round HALF_UP to two decimals. Apply one greatest eligible saving; ties prefer Product, earlier start, then UUID text order. Skip savings below 0.01 or results below 0.01. Reject Product flat amounts at or above the known selling price at save.

Targets stay fixed; a started Discount retains its start date. End now is immediate, retained and replay-safe. Identical create/update/end retries write no extra audit even with an old version or changed surrounding state. Changed stale intent conflicts. Category moves follow current membership; deactivating a previously targeted Category leaves its Discount applying. Public prices expose only an active, priced Product's six-field price projection, with no-store and request correlation; protected responses retain the bounded error envelope.

## Coverage by acceptance and sub-ticket

Ticket 71 merged the discount browser specs into [`discounts.spec.ts`](tests/browser/discounts.spec.ts.md) and removed the optional demo. Every case carries `@t16`.

| Case (`discounts.spec.ts`) | Covers | Projects |
| --- | --- | --- |
| E2E-16-09 | Access for visitors, Customers, Moderators and Admins | Chrome |
| E2E-16-10, `@smoke` | Keyboard Category discount, counts, price, history and reload | both |
| E2E-16-11 | Scheduled Product discount, one winner, edit and End now | both |
| E2E-16-12 | Lost update and End responses replay; a pending Save or End sends once | Chrome |
| E2E-16-10 | List and dialog at 375 px, a short viewport and 1280 px | both |

Calculation, calendar, authorization, migration, concurrency and log rules are backend tests (`StaffDiscountIT`, `DiscountRulesTest`, `ConcurrentDiscountIT`). Form errors, list recovery and late responses are in `tests/DiscountManager.test.ts` and `tests/discounts.test.ts`. Helper guards are unit-tested in `tests/catalogHelpers.test.ts`.

## Final local verification

2026-10-12/13, HEAD `7555e2d0654c9ade2edff9d44465553f565b3413` plus recorded working-tree source:

- Normal guarded backend verify passed 893 units/254 IT cases (one expected compatibility skip); compatibility passed the same counts without skips/failures/errors. Five successive eight-case concurrency runs passed (40 cases).
- Final npm verification passed lint with zero warnings, types, 599 units/28 files and production build. All 82 Discount UI cases passed on Chrome/Edge. The full cumulative browser run passed 498 cases, with only the two intentionally opted-out demo skips.
- Separate opted-in Chrome demo passed one test covering all seven accepted steps, real public prices, Moderator 403 and reload persistence. All 12 generated PNGs were personally viewed without visual defects; controlled-calendar boundaries remain the separate StaffDiscountIT proof.
- Live frontend integration passed seven cases/five files and the probe reported liveness/readiness up. Final source checks covered 81 files with zero missing mirrors/index mentions or whitespace issues; tracker validation passed 64 stories/496 children.
- Cleanup recorded browser roles/schemas/sessions `0|0|0`, no task listeners on 18080/3100/55436 and owned PostgreSQL stopped. Foreign clusters remained untouched.

Actual logs, failed attempts, source applicability and cleanup live in this worktree's ignored `.scratch/ticket-16-implementation/`, including `cumulative-evidence.md`, `frontend-final-verify-8.log`, `browser-final-full-6.log`, `browser-final-demo-2.log`, `source-change-since-cumulative.json` and `final-resource-cleanup.json`. Only the opted-in demo readiness barrier changed after the cumulative pass; the other 80 source hashes remained unchanged and final frontend/demo checks cover that change. Commit/revision mapping is separate from this local proof.

Both configured Playwright projects (`chrome`, `msedge`) run these specs; `@chrome-only` cases run on Chrome only. A per-test guard refuses date-based fixtures near 17:55–18:05 UTC; rerun after the guard window rather than interpreting this as feature success.

## Historical preparation and review

On 2026-10-11 before implementation, reviewed discovery listed 148 Discount executions and frontend verification passed 537 units. Earlier baseline suites passed 346 Chrome/Edge cases and 821 backend units; representative Discount calls failed as expected because routes, tables and navigation were absent. These are historical authoring/baseline results, not the current feature state. Compiler-only future declarations were never installed or executed.

Review strengthened response privacy, replay, page ties, history/audit, mixed-state counts, pending commands, delayed target search and focus boundaries. Production calculator/rules/service/controller/security and client/component units are now implemented. Meaningful recovery/focus regressions failed before repairs, then final suites passed. Unknown create outcomes retain original UUID/body across Cancel/Refresh until exact retry resolves. Native dialog close precedes parent focus restoration; keyboard boundaries and confirmation focus pass on both browsers.

The controlled writer test proves complete old state while blocked, then complete new state after commit; arbitrary read materialization spanning commit is not claimed. Viewport evidence covers 375/1280px layouts, short-viewport usability, labels, 44px targets and keyboard behavior; physical/on-screen keyboards are not claimed. Query counts do not establish a latency SLA or Ticket 59 load acceptance.

## Development gates

From the worktree's `frontend`, after `npm ci`:

```powershell
npm run verify
npm run test:browser -- --list --grep "@t16"
npm run test:browser -- --grep "@t14"
npm run test:browser -- --grep "@t16"
npm run test:browser -- --grep "@smoke"
```

Browser execution needs the current built jar, PostgreSQL 18 **UTF8** `medi_wish_test` on the task-owned port 55436 and free ports 18115/3115. Earlier runs used owned 55433 before that port became another task's cluster. In the **same** PowerShell process set `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55436` and `PSQL=C:\Program Files\PostgreSQL\18\bin\psql.exe`. Check the cluster/encoding and occupied ports first. The existing `testApi.ts` starts its own API with random secrets and a disposable role/schema, positively verifies migration ownership, and cleans up only its objects. Never fall back to port 5432 or copy development `.env`. Do not stop a shared cluster or another task's processes.

Backend production types and additive Product price/history projections are implemented and passed final native suites. Use ordinary `-DskipTests package` inside the guarded browser wrapper. Historical missing-feature/compiler-only runs are not current acceptance evidence.

## Cross-story and remaining obligations

Stories 08/11/14 participate through current-role/MFA sessions, Admin pricing, catalog membership, history and real fixture creation. The final cumulative run includes all prior delivered suites. The optional image journey applies only after Ticket 15 has actually merged; this branch has no image contract to exercise yet.

Snapshot, migration, controlled-calendar, restart, concurrent-write, query and log tests passed against implementation. T8 has passing integrated verification and demo/screenshot evidence; commit/revision mapping and story closure are recorded separately.

Cart 23/24 must read current prices; Order 25 must copy the accepted price/discount snapshot and add the real accepted-order immutability regression; reduction 39 must retain that snapshot. Public storefront 17, offers 18, price filtering 19, cache invalidation 20 and import/export 21/22 remain their named later boundaries. No cart, Order or provider behavior is fabricated here. D9 Preview and “loses to” hints remain excluded.

Actual counts, commands, results, source hashes and cleanup are recorded in this Ticket 16 worktree's ignored `.scratch/ticket-16-implementation/` evidence and continuation handoff. Discovery and helper passes are not proof that the Discount feature works.

The review regressions in the next three paragraphs ran as browser cases at the time; Ticket 71 later moved them to component tests or merged them into the cases above.

Review recovery regressions extend the existing real API manager journeys: selecting the same status/page preserves rows and counts, repeated selection while a real read is held does not duplicate it, and selecting a later-page tab returns to page zero. Stale edit Reload closes and reads current data without announcing a save, retains the other Admin's stored version/value, and leaves focus on the selected status tab. These added assertions passed in the final integrated run recorded below.

The real 21-fixture paged-manager journey additionally holds the real nonempty page-1 GET while keyboard Next is pending and requires focus on the selected Active tab throughout loading. It then substitutes two explicitly controlled UI-state responses: an empty page with zero total/count must keep selected-tab focus without a pager; an empty later page with total/count 20 must focus enabled Previous while Next is disabled. Each substitution restores page zero through an unchanged real response and checks actual counts; the real total remains unchanged. These assertions prove browser rendering and focus recovery under concurrent-empty response shapes, not actual expiry or persistence of an empty shared schema. Real paging, creation and persistence assertions remain separate, and no existing shared Discount is ended. These assertions passed in the final integrated run recorded below.
The E2E-16-12 malformed-enum list case fetches a real successful nonempty Active response, guards the first row's ACTIVE string status, then changes only that status to a single-element JSON array. It requires the exact bounded invalid-response copy, Retry and no table. After removing the controlled interceptor, Retry forwards a fresh real response unchanged and checks its rendered rows, counts, enabled creation and cleared alert. This proves the browser response-shape boundary and recovery; it does not claim the backend emits malformed enum values. Shared applied-discount/history enum paths have unit regressions. This case passed in the final integrated run recorded below.

The E2E-16-12 picker Retry focus regression fetches an actual nonempty terminal-200 Category page before aborting its delivery. Retry holds a fresh real page-zero response unchanged, asserts the removed Retry transfers keyboard focus to the enabled checked Category radio while the target is disabled, and verifies focus after recovery. A second dialog cycle moves focus with Tab to Value while the response is held and requires that position to survive recovery. Returned option names and IDs are checked against the exact real retry body; additional Category pages use the actual API. Held routes and listeners are cleaned up in finally. Product-branch and repeated-failure behavior have component unit coverage. This case passed in the final integrated run recorded below.
Final review verification on 2026-10-15, HEAD 34e3240 with uncommitted review fixes: npm run test:browser -- --max-failures=1 --trace retain-on-failure passed 502 checks (251 Chrome and 251 Edge), with two opted-out demo skips and zero failures in one fresh 46-minute run. This includes all review regressions and the corrected alert locators; the preceding failed/partial run is not counted. Runtime source hashes were unchanged throughout. Task-owned browser database roles, schemas and sessions were all zero after cleanup, and the owned PostgreSQL process stopped. Temporary review reports and execution logs are removed at the user's request.

The final live API gate on 2026-10-15 also passed npm run test:integration (7 tests across 5 files) and npm run probe (liveness and readiness up), using the same reviewed source. Its task-owned database role/schema/session cleanup was zero and the owned server stopped.

Ticket 67 moved backend tests named above: `DiscountCalendarTest` into `DiscountRulesTest`; `EffectivePriceTest` was removed (it only repeated the record declaration).
