# Ticket 39 E2E and higher-level tests

Record support-agreed Product removals and quantity reductions. Worktree `worktrees\ticket-39-order-revisions`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `39-e2e-test-plan.md`; the behavior contract (route, payload, error order, copy, UI) by `39-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/39 - Record support-agreed Product removals and quantity reductions/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are recorded in the backend docs.

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-39-01 to API-39-03 | [`revisionApi.spec.ts`](tests/browser/revisionApi.spec.ts.md) | exact projections, denied paths, the single-cause `409`/`400` matrix (Chrome only) |
| E2E-39-01 to E2E-39-07 | [`revisionPages.spec.ts`](tests/browser/revisionPages.spec.ts.md) | the reduce dialog, contents tabs and History, customer and guest views, flagged review again, reduce-to-empty, stale pages, invalid edits, wrong actors |
| E2E-39-11 to E2E-39-15 | [`revisionRegression.spec.ts`](tests/browser/revisionRegression.spec.ts.md) | no repricing after catalog changes, revision x pickup, double submit and lost answers, private data, revisions then cancellation |
| E2E-39-20 | [`revisionSmoke.spec.ts`](tests/browser/revisionSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-39-21 | [`revisionA11y.spec.ts`](tests/browser/revisionA11y.spec.ts.md) | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-39-30 | [`revisionDemo.spec.ts`](tests/browser/revisionDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-39-01 | [`staffOrders.integration.test.ts`](tests/staffOrders.integration.test.ts.md) | the Moderator's revision; the anonymous `401` and Customer `403` are now `RouteAccessIT` |

Helpers: [`revisionSupport.ts`](tests/browser/revisionSupport.ts.md), unit-checked by [`orderHelpers.test.ts`](tests/orderHelpers.test.ts.md). Edited for Ticket 39: [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md), [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md), [`dispatchSupport.ts`](tests/browser/dispatchSupport.ts.md), [`guestTrackingSupport.ts`](tests/browser/guestTrackingSupport.ts.md), [`cancellationSupport.ts`](tests/browser/cancellationSupport.ts.md), [`fakeApi.ts`](tests/fakeApi.ts.md), the two contract fixtures ([`codCollectionContract.json`](tests/fixtures/codCollectionContract.json.md), [`deliveryOutcomeContract.json`](tests/fixtures/deliveryOutcomeContract.json.md)) and the four matching unit tests.

## Assumptions and deviations

- Copy parameter names the plan does not pin are assumed in `revisionSupport.ts`: `newQuantityLabel` {product}; `noteCount` {count}; `newTotal` {total, was}; `save` {revision}; `contents.current` {revision}; `contents.change` {from, to}; `historyEntry.revision` {revision, changes, time, actor}; `historyEntry.agreement` {note}; `approveContents` {revision}; `lines.reduced` {original}; `originally` {total}. The implementation must use them, or the helper and this page change together.
- E2E-39-06 assumes the note error appears after the field is touched or blurred, not on the first keystroke.
- `seedRevisionProducts` returns the pack's Admin Discount as `packDiscount` so E2E-39-11 can end it. `plainThreeOrder` (the Sanity fixture) builds `plain` x 3 from `seedReviewProducts`, with no Discount.
- Revision line numbers are `order_lines.line_number`; in `threePack` and `twoPackOnePlain` `pack` is line 1 and `plain` line 2; in `flaggedTwoPackTwo` `flagged` is line 1 and `pack` line 2.
- The cutoff is read, never changed, so no spec needs `withCutoff`.
- `cancellationSupport.ts` (Ticket 38) gained optional trailing `revised` parameters; Ticket 38 callers are unaffected.
- Single worker: `moneyFingerprint` and `tableFingerprints` include global table counts, so E2E-39-01/11/15/20 and API-39-01/03 assume no other test writes those tables meanwhile. E2E-39-30 step 9 compares only the `accepted` part, since its own step 6 adds a collection.
- DOM assumed by `revisionSupport.ts`: the Contents panel is a `role="tabpanel"` whose lines are `tbody tr` or `.line-item` (one per Order line); the Removed marker is a `.chip`; the staff totals sit in `.totals`, a `dl` or a `table`; the revision and agreement History lines are separate elements; the dialog's new-total and review-again lines sit in a polite live region (matched as part of its text, so one region may hold both); the Manual review card's confirm button keeps the plain "Approve" label (`approveRevisedInPage`).
- Customer total label: plan 10.2 shows "Total to pay" (`orders.totalToPay`) without a revised-only condition. If it applies to every Order, the existing pins `accountOrdersPages.spec.ts` (totals row) and `guestTrackingSupport.expectTrackedView` (`orderHistoryCopy.total`) must change with the implementation; they are not changed here.
- Left to the implementation sub-tickets (plan section 12 / C16): `customerMessagesContract.json`, `notificationFailuresSupport` `messageEvents` (`ORDER_REVISED`) and `codCollectionSupport` payable expectations. Existing COD specs read `storedOrderOf(...).originalTotal` as payable, which holds only for never-revised Orders.

## Expected red until the feature lands

- Every browser spec and N-39-01 fail at their first positive control (no **Reduce or remove**, revise route answers `404`).
- `revisionSupport.test.ts`: "finds every messages/en.json key" and the copy-dependent patterns fail with `MISSING_MESSAGE` until the 38 Ticket 39 `en.json` keys exist.
- Production unit tests that use the widened `fakeApi.ts` and the two contract fixtures (for example `staffOrders.test.ts`, `deliveryOrders.test.ts`, `StaffOrderDetail.test.tsx`, `OrderDetail.test.tsx`, `orders.test.ts`) go red until the production types, clients and components carry the revision fields (plan C20).

## Commands

From `frontend/`: `npm run typecheck`, `npm run lint`, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit` (changed helper tests: `revisionSupport`, `orderHistorySupport`, `dispatchSupport`, `staffOrdersSupport`, `guestTrackingSupport`). Browser specs run against ports 18115/3115 by tag, for example `npx playwright test --grep @t39-T5`; the demo needs `MEDI_WISH_DEMO_DIR` set to an absolute path outside the repository.

## Verification

Written test-first on 2026-12-13; review findings applied the same day (worktree on `70146779` plus uncommitted changes). `npm run typecheck` and `npm run lint` are clean. `npx vitest run --project unit` with `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433`: 3197 of 3434 pass; the 237 failures are in 13 files, all expected red: `revisionSupport.test.ts` (2, `MISSING_MESSAGE`) and the C20 importers of the widened fake and fixtures (`staffOrders`, `orders`, `guestTracking`, `codCollectionContract`, `deliveryOutcomeContract`, `StaffOrderDetail`, `OrderDetail`, `GuestTracking`, `CancelOrder`, `ManualReviewSection`, `DispatchSection`, `CollectionSection`). Without the `TEST_DB_*` variables the SQL-reader helper tests also fail (environment, not a test failure). Playwright and the Node integration test were not run.

## Merge of `dev` (Ticket 35 refunds) and focused runs, 2026-12-14

`dev` at `2cd9cac3` merged into the branch as `8441e5ec`; 131 conflicts, both tickets' behaviour kept. Collection excess and refund review use the revised payable. On `8441e5ec`: backend `./mvnw.cmd -o test` 2005 passed; full IT phase (`backend.ps1`, label `t39-merge-it-final`) 1242 run, 0 failures, 1 skipped. Frontend typecheck and lint clean; `vitest --project unit` (with `TEST_DB_*`) 3669 passed. Playwright on Chrome and Edge: `@t39|@t35` 62 passed, 10 skipped (Edge API-only and demos); the affected specs 508 passed, 45 skipped, 7 timeouts that each passed on rerun (no requests reached the API during the stalls; load from a parallel IT run). Node integration plus probe: 60 passed, 6 skipped, probe up; N-39-01 and N-35-01 6 of 6. The pre-merge run at `dfd1122c` found one test defect, fixed in `d1c1da95` (the E2E-39-03 positive control now expects `APPROVED`).

### In-app browser walk-through, 2026-12-14, `8441e5ec`

Synthetic data seeded by a temporary harness spec (deleted afterwards, never committed) on a run-owned role and schema of cluster 55433. API on 18115, `next start` on 3115, both unshifted; a temporary `turbopack.root` for the `node_modules` junction, reverted. Everything passed and no fix was needed.

- **Moderator, plain Order:** **Reduce or remove** opens the dialog. Typing 4 for a quantity of 3 shows "Enter a whole number from 0 up to the current quantity." and keeps **Save revision v2** disabled. With " 1 " (spaces ignored), 0 for the second line and a note, the preview reads "New total ৳44.25 (was ৳117.25)". Saving shows "Order revised.", Current (v2) with "3 → 1" and "Removed", and Current total ৳44.25. After a reload, Payment reads Order total ৳44.25, Customer messages list "Order revised" SMS and Email as Sent, and History shows "Revision v2: reduced … 3 → 1; removed …" with the actor and the agreement note.
- **Moderator, flagged Order:** after **Approve**, lowering the flagged line 2 → 1 brings back "Review pending" with **Approve contents v2**, and the total is ৳97.25.
- **Every line to 0:** shows "To remove every product, cancel the order instead." and saves nothing. The guest Order was then reduced 2 → 1.
- **Customer:** My orders lists the current totals (৳44.25, ৳97.25). The Order page shows "Reduced from 3 with your agreement", the removed line struck through as "Removed with your agreement", Total to pay ৳44.25 and "Originally ৳117.25". The staff agreement note appears nowhere on the page (OQ1). At 375 px there is no horizontal overflow.
- **Guest:** `/track` shows "Reduced from 2 with your agreement", Total to pay ৳63.25 and "Originally ৳90.25".
- **Console and cleanup:** the console had only the expected pre-sign-in 401s. The harness teardown passed, and ports 18115/3115 were free afterwards.

## Post-merge sanity on `dev`, 2026-12-14, `c317a3a5`

The tree is the same as the branch at `2391f1ea`. The jar and the frontend were rebuilt in the main checkout. E2E-39-20 passed on Chrome and Edge (2 tests; `browser.ps1`, label `t39-dev-sanity-smoke`). Node integration (label `t39-dev-sanity-node`): 32 files passed and 1 skipped; 60 tests passed and 6 skipped. `npm run probe` returned `{"liveness":"up","readiness":"up"}`. N-39-01 run alone with the verbose reporter: both tests passed (the bounded 401 without a Bearer token; the Customer's 403 and the Moderator's 3 → 2 at 200).
