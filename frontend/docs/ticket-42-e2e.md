# Ticket 42 E2E and higher-level tests

Record actual cash-on-delivery collections separately from delivery. Worktree `worktrees\ticket-42-cod-collection`, branch `ticket-42-cod-collection`. **Status: the frontend browser, API and Node tests were written test-first on 2026-12-10; they fail until the feature exists and have not been run against a server.**

**Authority.** The case content, ids, tags and commands are owned by the ticket's `42-e2e-test-plan.md`; the behavior contract (routes, payloads, error codes, copy) by `42-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/42 - Record actual cash-on-delivery collections separately from delivery/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are documented there.

## Cases and specs

| Case | Spec | Tags (all also `@t42`) | Proves |
| --- | --- | --- | --- |
| API-42-01 | [`codCollectionApi.spec.ts`](tests/browser/codCollectionApi.spec.ts.md) | `@t42-T5 @cross-34-42 @cross-41-42` | the widened `payment` is exact on Delivered and Out Orders; record, void and re-record answer exact projections; `collection=DUE` follows the state; reads write nothing |
| API-42-02 | `codCollectionApi.spec.ts` | `@t42-T5 @security` | `403` for the assignee and a Customer, `401` anonymous, the Ticket 34 `404` for an unknown id, an Admin records |
| API-42-03 | `codCollectionApi.spec.ts` | `@t42-T5 @security` | refusal matrix (`409`, `400`, `415`); nothing written; positive control |
| E2E-42-01 | [`codCollectionPages.spec.ts`](tests/browser/codCollectionPages.spec.ts.md) | `@t42-T5 @regression @cross-25-42 @cross-26-42 @cross-33-42 @cross-34-42 @cross-40-42 @cross-41-42` | delivery wrote nothing; M finds the Order under Cash to record and records it; it persists; K sees nothing about payment; nothing else changed |
| E2E-42-02 | `codCollectionPages.spec.ts` | `@t42-T5 @cross-30-42 @cross-41-42 @cross-44-42` | shortfall and excess on retried guest Orders; hints and figures |
| E2E-42-03 | `codCollectionPages.spec.ts` | `@t42-T5 @regression @cross-34-42 @cross-41-42` | only a Delivered Order offers the action |
| E2E-42-04 | `codCollectionPages.spec.ts` | `@t42-T5` | the dialog refuses bad entries before sending; the API refuses two bodies; still not collected after a reload |
| E2E-42-05 | `codCollectionPages.spec.ts` (two tests) | `@t42-T5 @security @cross-08-42 @cross-40-42` | browser guard: Confirm delivery has no cash field and D1 cannot open the staff detail; API: D1's record and void are `403`, M records |
| E2E-42-06 | `codCollectionPages.spec.ts` | `@t42-T5` | void with a reason, then record again; history keeps both |
| E2E-42-11 | [`codCollectionRegression.spec.ts`](tests/browser/codCollectionRegression.spec.ts.md) | `@t42-T6 @concurrency` | the stale page cannot record a second collection |
| E2E-42-13 | `codCollectionRegression.spec.ts` | `@t42-T6 @recovery` | double submit and lost record and void answers |
| E2E-42-14 | `codCollectionRegression.spec.ts` | `@t42-T6 @security @cross-08-42` | a Moderator demoted with the dialog open gets `401` and the sign-in page |
| E2E-42-15 | `codCollectionRegression.spec.ts` | `@t42-T6 @security` | money data stays out of URLs, titles, storage, console, logs and customer pages |
| E2E-42-20 | [`codCollectionSmoke.spec.ts`](tests/browser/codCollectionSmoke.spec.ts.md) | `@t42-T7 @smoke` | smoke (Sanity) |
| E2E-42-21 | [`codCollectionA11y.spec.ts`](tests/browser/codCollectionA11y.spec.ts.md) | `@t42-T7 @a11y @compat` | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-42-30 | [`codCollectionDemo.spec.ts`](tests/browser/codCollectionDemo.spec.ts.md) | `@t42-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-42-01 | [`codCollection.integration.test.ts`](tests/codCollection.integration.test.ts.md) | Vitest `integration` | anonymous `401`, Customer `403`; under the harness the staff-only record, the assignee's `403` and the replay `409` |

Helpers: [`codCollectionSupport.ts`](tests/browser/codCollectionSupport.ts.md), unit-checked by [`codCollectionSupport.test.ts`](tests/codCollectionSupport.test.ts.md). Edited for Ticket 42 (plan section 12): [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md) (the Cash to record tab, `?collection=DUE`, the widened `payment` and `expectPayment`) and [`staffOrdersSupport.test.ts`](tests/staffOrdersSupport.test.ts.md).

## Isolation rules

- Every DeliveryPerson is fresh (`deliveryPerson`), and staff queues are global, so Orders are found by Tracking Number. Every refusal has a positive control, is sent at the current version with one cause, and the version and `collectionRows` are read back unchanged.
- No bare `page.reload()` or `page.goto()`: `settledGoto`, `openCollectionDetail`, `queueUi` and `collectionUi` wait for the network first.
- No Tracking Number, id, password, mobile, address, name, amount, note or reason in a title, assertion message or demo line. Comparisons of collection rows, totals and `payment` amounts are booleans (`expectSame`, `expectPayment`), so failure output prints none of them; page locator assertions still print the synthetic text they look for. Notes and reasons are `Synthetic: ... <6 hex>` or, in E2E-42-15, a markup payload from `injection`.
- E2E-42-14 demotes a fresh Moderator, never the shared one; E2E-42-15 uses a distinctive excess so an amount match in a log or customer answer cannot be a coincidence.

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/codCollectionSupport.test.ts tests/staffOrdersSupport.test.ts
npx playwright test --project=chrome --grep "@t42-T5"
npx playwright test --grep "@t42"
npx playwright test --grep "@t41|@t40|@t34"
```

The SQL-reader unit rows need `TEST_DB_HOST`/`TEST_DB_PORT` set (`psql` itself is mocked). N-42-01 runs under the harness command in [`browser/testApi.ts`](tests/browser/testApi.ts.md#running-the-other-live-checks). Demo: set `MEDI_WISH_DEMO_DIR` to an absolute path outside the repository.

## Sanity (post-merge into `dev`)

Exactly **E2E-42-20** (Chrome and Edge), **N-42-01** (both halves) and **`npm run probe`** (e2e plan section 11); nothing else after the merge.

## Deviations while writing the specs

Recorded 2026-12-10:

- **Red-expected cases.** API-42-01 to 03, N-42-01 (a Bearer-less POST gets the CSRF `403` until T4), E2E-42-01, 04 and 20 fail until the feature exists. E2E-42-05 is two tests: the browser guard is a green characterization test before the feature; the API test is red until T4 (its positive control fails, and before T4 its `403` rows could come from CSRF).
- **Dhaka clock.** `dhakaInput` formats the Asia/Dhaka `datetime-local` value inside the helper because `src/lib/dateTime.ts` has no such formatter before the feature; the implementer may re-point it.
- **Ticket 34, 37 and 41 specs edited (plan section 12).** The two-key `payment` `toEqual` assertions in `staffOrdersPages.spec.ts` (E2E-34-05), `staffOrdersDemo.spec.ts` (step 3) and `deliveryOutcomeApi.spec.ts` (API-41-01) now call `expectPayment` (nothing collected); the Payment copy checks in those specs, `deliveryOutcomePages.spec.ts` (E2E-41-01, 03) and `manualReviewPages.spec.ts` (E2E-37-02) now assert the "COD · not collected" chip through `paymentChip`. They are red until the backend widens `payment` (T2) and the page shows the chip (T3), like every spec that goes through `expectStaffOrderDetail`.
- **Contract fixture.** The optional T1 fixture and unit check (`tests/fixtures/codCollectionContract.json`, U-42-F5) are not written; the frontend contract is pinned by `collectionCopy`, `expectPayment` and the request-body checkers.
- **Lost-answer cases.** E2E-42-13 waits for the detail reload directly, because a lost answer has no response for the usual `record()` helper to await.

## Verification

Each run records revision, date, commands and counts; environment blocks are kept separate from failures.

**Test-first authoring check, 2026-12-10, `27e71d6` plus uncommitted test files.** No browser spec and no N-42-01 has run against a server (they must fail until the feature exists).

| Command (from `frontend`) | Result |
| --- | --- |
| `npx tsc --noEmit` (`npm run typecheck`) | clean |
| `npm run lint` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55432 npx vitest run --project unit tests/staffOrdersSupport.test.ts tests/codCollectionSupport.test.ts` | 2 files, 74 passed |

**Review fixes, 2026-12-10, `27e71d6` plus uncommitted test files.** API-42-03's positive control uses B's own total and Delivered minute; E2E-42-04 reloads and is no longer `@regression`; E2E-42-05 split into a browser guard and an API test; the duplicate tab-order test and filler assertions removed; E2E-42-02, 04 and 06 gained the planned pickup-minute, required-label, reload and Cash to record checks; E2E-42-21 lists P and reaches the detail and the amount by keyboard; amount, note and reason comparisons are booleans; N-42-01 records at the Delivered minute; the Ticket 34, 37 and 41 specs follow plan section 12. Playwright and N-42-01 not run (no server; test-first).

| Command (from `frontend`) | Result |
| --- | --- |
| `npm run lint` | clean |
| `npm run typecheck` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55432 npx vitest run --project unit tests/staffOrdersSupport.test.ts tests/codCollectionSupport.test.ts` | 2 files, 75 passed |

**Focused branch runs, 2026-12-12, `9c288ab`** (Chrome and Edge, test API on cluster 55433): `npx playwright test --grep "@t42"` 29 passed, 5 skipped (demo needs `MEDI_WISH_DEMO_DIR`; API specs Chrome-only), twice in a row; full unit project 116 files, 3128 passed. At `bf8d28f`: `@t41|@t40|@t37|@t34|@t33|@t30|@t44` 186 passed, 24 skipped; `privacy` and `staffRoles*` 120 passed; N-42-01 and N-41/40/37/34-01 10 passed; `npm run probe` up. Fixes found by these runs: the `staffDetailUi().open` summary locator (`xpath=./summary`, E2E-42-06) and `tabTo` limits of 12 for the note and reason (Chrome's `datetime-local` has several Tab stops, E2E-42-21).

**After merging `dev` (Ticket 52), 2026-12-13, `b57b69a`** (ports shifted by 200, Chrome and Edge): `@t42` 29 passed, 5 skipped; `@t52` 34 passed, 8 skipped; `@t41|@t40|@t37` 79 passed, 15 skipped; `privacy` and `staffRoles*` 120 passed; N-42-01, N-52-01 and N-41/40/37/34-01 12 passed; `npm run probe` up. Unit 120 files, 3308 passed; backend unit 1897 passed; focused ITs (`CodCollection*IT,StaffOrder*IT,Notification*IT,GuestPasswordRegenerationIT,DeliveryOutcome*IT,ManualReview*IT,Dispatch*IT,*MigrationIT`) 351 passed.

**In-app browser walk-through, 2026-12-13, `b57b69a`** (merged with dev incl. Ticket 52; synthetic data, test API on 18115 and `next start` on 3115). Moderator: eight tabs (Cash to record before Failed messages); Cash to record lists the four uncollected Delivered Orders oldest first, excluding the collected and Out for delivery Orders. Detail: header "Record cash collected", Payment "COD · not collected". Short amount 30 → hint "৳6.25 less than the order total", label switches to "Note (required)", submit refused with "Add a note explaining the difference."; with a note → "Cash collection recorded.", chip "COD · collected", Collected ৳30.00, Less than the order total ৳6.25, entry with received/recorded times, recorder and note. Void with an empty reason → "Write a reason."; with a reason → "Collection voided.", state back to not collected, entry under Earlier records, Record action back. Re-record of the prefilled total with no note → collected ৳36.25. Out for delivery Order: no record action. 375 px: record dialog 337 px wide, no horizontal overflow. DeliveryPerson: redirected away from staff order detail; My deliveries shows only the existing "Cash to collect" amount, no cash entry field (OD1). Customer: the order detail shows no collection, amount, note or void (OD8). Console: only expected 401s from the short test token (each retried) and one 404 from a mistyped URL during the walk.

**Post-merge sanity on `dev`, 2026-12-13, `3e38fc5`** (main checkout, jar rebuilt, ports 18115/3115, cluster 55433): `npx playwright test tests/browser/codCollectionSmoke.spec.ts` (E2E-42-20) 2 passed (Chrome, Edge); N-42-01 (`npx vitest run --project integration tests/codCollection.integration.test.ts` inside the `startTestApi` harness) 2 passed; `npm run probe` `{"liveness":"up","readiness":"up"}`.
