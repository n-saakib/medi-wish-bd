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
| N-39-01 | [`revision.integration.test.ts`](tests/revision.integration.test.ts.md) | both halves of the Node failure path |

Helpers: [`revisionSupport.ts`](tests/browser/revisionSupport.ts.md), unit-checked by [`revisionSupport.test.ts`](tests/revisionSupport.test.ts.md). Edited for Ticket 39: [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md), [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md), [`dispatchSupport.ts`](tests/browser/dispatchSupport.ts.md), [`guestTrackingSupport.ts`](tests/browser/guestTrackingSupport.ts.md), [`cancellationSupport.ts`](tests/browser/cancellationSupport.ts.md), [`fakeApi.ts`](tests/fakeApi.ts.md), the two contract fixtures ([`codCollectionContract.json`](tests/fixtures/codCollectionContract.json.md), [`deliveryOutcomeContract.json`](tests/fixtures/deliveryOutcomeContract.json.md)) and the four matching unit tests.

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
- Production unit tests that use the widened `fakeApi.ts` and the two contract fixtures (for example `codCollectionContract.test.ts`, `deliveryOutcomeContract.test.ts`, `StaffOrderDetail.test.tsx`, `OrderDetail.test.tsx`, `orders.test.ts`) go red until the production types, clients and components carry the revision fields (plan C20).

## Commands

From `frontend/`: `npm run typecheck`, `npm run lint`, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit` (changed helper tests: `revisionSupport`, `orderHistorySupport`, `dispatchSupport`, `staffOrdersSupport`, `guestTrackingSupport`). Browser specs run against ports 18115/3115 by tag, for example `npx playwright test --grep @t39-T5`; the demo needs `MEDI_WISH_DEMO_DIR` set to an absolute path outside the repository.

## Verification

Written test-first on 2026-12-13; review findings applied the same day (worktree on `70146779` plus uncommitted changes). `npm run typecheck` and `npm run lint` are clean. `npx vitest run --project unit` with `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433`: 3197 of 3434 pass; the 237 failures are in 13 files, all expected red: `revisionSupport.test.ts` (2, `MISSING_MESSAGE`) and the C20 importers of the widened fake and fixtures (`staffOrders`, `orders`, `guestTracking`, `codCollectionContract`, `deliveryOutcomeContract`, `StaffOrderDetail`, `OrderDetail`, `GuestTracking`, `CancelOrder`, `ManualReviewSection`, `DispatchSection`, `CollectionSection`). Without the `TEST_DB_*` variables the SQL-reader helper tests also fail (environment, not a test failure). Playwright and the Node integration test were not run.
