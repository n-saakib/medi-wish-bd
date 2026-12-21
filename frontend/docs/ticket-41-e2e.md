# Ticket 41 E2E and higher-level tests

Record delivery success, failed attempts, retry and return. Worktree `worktrees\ticket-41-delivery-outcomes`, branch `ticket-41-delivery-outcomes`, cut from `dev` at `ca5c69e`. **Status: the frontend browser, API and Node tests were written test-first on 2026-12-10; they fail until the feature exists and have not been run against a server.**

**Authority.** The case content, ids, tags and commands are owned by the ticket's `41-e2e-test-plan.md`; the behavior contract (routes, payloads, error codes, copy) by `41-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/41 - Record delivery success, failed attempts, retry and return/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are documented there.

## Cases and specs

| Case | Spec | Tags (all also `@t41`) | Proves |
| --- | --- | --- | --- |
| API-41-01 | [`deliveryOutcomeApi.spec.ts`](tests/browser/deliveryOutcomeApi.spec.ts.md) | `@t41-T5 @cross-40-41 @cross-34-41` | delivered, failed, retry, failed again and returned answer exact projections; reads write nothing |
| API-41-02 | `deliveryOutcomeApi.spec.ts` | `@t41-T5 @security` | identical `404`s for another DeliveryPerson, `404` for a non-assignee Moderator, `403`/`401`, `403` on staff routes |
| API-41-03 | `deliveryOutcomeApi.spec.ts` | `@t41-T5 @security` | refusal matrix (`409` one cause each at the current version, `400` notes, `415`); positive control |
| E2E-41-01 | [`deliveryOutcomePages.spec.ts`](tests/browser/deliveryOutcomePages.spec.ts.md) | `@t41-T5 @regression @cross-25-41 @cross-30-41 @cross-33-41 @cross-34-41 @cross-40-41 @cross-44-41` | Delivered by the assignee; staff, Customer and guest views after reload; nothing else changed |
| E2E-41-02 | `deliveryOutcomePages.spec.ts` | `@t41-T5 @cross-34-41 @cross-40-41` | Couldn't deliver with a note, staff retry, second attempt delivered |
| E2E-41-03 | `deliveryOutcomePages.spec.ts` | `@t41-T5 @regression @cross-33-41 @cross-34-41` | Record return; no money or catalog change; Customer sees Returned |
| E2E-41-04 | `deliveryOutcomePages.spec.ts` | `@t41-T5` | an invalid note is refused and nothing changes |
| E2E-41-05 | `deliveryOutcomePages.spec.ts` | `@t41-T5 @security @cross-08-41 @cross-40-41` | other DeliveryPeople and staff see no outcome button |
| E2E-41-06 | `deliveryOutcomePages.spec.ts` | `@t41-T5 @cross-30-41 @cross-33-41` | customer tracker per status |
| E2E-41-11 | [`deliveryOutcomeRegression.spec.ts`](tests/browser/deliveryOutcomeRegression.spec.ts.md) | `@t41-T6 @regression` | stale pages after a competing outcome (`409`, `409`, `404`) |
| E2E-41-13 | `deliveryOutcomeRegression.spec.ts` | `@t41-T6 @recovery` | double submit and lost answers |
| E2E-41-14 | `deliveryOutcomeRegression.spec.ts` | `@t41-T6 @security @cross-08-41` | ineligible assignee: staff record the failed attempt and retry to someone else |
| E2E-41-15 | `deliveryOutcomeRegression.spec.ts` | `@t41-T6 @security` | the note and Order values stay out of URLs, titles, storage, console and logs |
| E2E-41-20 | [`deliveryOutcomeSmoke.spec.ts`](tests/browser/deliveryOutcomeSmoke.spec.ts.md) | `@t41-T7 @smoke` | smoke (Sanity) |
| E2E-41-21 | [`deliveryOutcomeA11y.spec.ts`](tests/browser/deliveryOutcomeA11y.spec.ts.md) | `@t41-T7 @a11y @compat` | keyboard, labels, announcements, 44 px targets, 375/1280 px, tracker |
| E2E-41-30 | [`deliveryOutcomeDemo.spec.ts`](tests/browser/deliveryOutcomeDemo.spec.ts.md) | `@t41-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-41-01 | [`deliveryOutcomes.integration.test.ts`](tests/deliveryOutcomes.integration.test.ts.md) | Vitest `integration` | anonymous `401`, Customer `403`; under the harness the assignee-only Delivered |

Helpers: [`deliveryOutcomeSupport.ts`](tests/browser/deliveryOutcomeSupport.ts.md), unit-checked by [`deliveryOutcomeSupport.test.ts`](tests/deliveryOutcomeSupport.test.ts.md). Edited for Ticket 41 (plan section 12): [`dispatchSupport.ts`](tests/browser/dispatchSupport.ts.md), [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md), [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md) and their unit tests; the Ticket 40 specs ([`dispatchPages`](tests/browser/dispatchPages.spec.ts.md), [`dispatchRegression`](tests/browser/dispatchRegression.spec.ts.md), [`dispatchSmoke`](tests/browser/dispatchSmoke.spec.ts.md), [`dispatchA11y`](tests/browser/dispatchA11y.spec.ts.md), [`dispatchDemo`](tests/browser/dispatchDemo.spec.ts.md)) for the new **To deliver** default tab; and the "no progress tracker" assertions of [`accountOrdersPages`](tests/browser/accountOrdersPages.spec.ts.md) and [`guestTrackingPages`](tests/browser/guestTrackingPages.spec.ts.md), which now check the read-only tracker with `expectTracker` instead.

## Isolation rules (plan section 4)

- Every DeliveryPerson is fresh (`deliveryPerson`, username `aa.dp.<12 characters>`), so its delivery list is asserted exactly; staff queues are global and searched by Tracking Number.
- Every refusal has a positive control, is sent at the current version with one cause, and the version is read back unchanged. A stale row sends exactly one version below the current one.
- No bare `page.reload()` or `page.goto()`: `settledGoto`, `openDispatchDetail`, `outcomeUi`/`deliveryUi` and `queueUi` wait for the network first. `selectTab` is not used on an already-pressed tab (it sends no request).
- No Tracking Number, id, password, mobile, address, name or note in a title, assertion message or demo line. Notes are `Synthetic: nobody home <6 hex>` or, in E2E-41-15, a markup payload from `injection`.
- Demotions (`apiSuperAdmin` + `changeRole`) are restored in `finally`.

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/deliveryOutcomeSupport.test.ts tests/dispatchSupport.test.ts tests/staffOrdersSupport.test.ts tests/orderHistorySupport.test.ts tests/manualReviewSupport.test.ts tests/guestOrdersSupport.test.ts tests/guestTrackingSupport.test.ts
npx playwright test --project=chrome --grep "@t41-T5"
npx playwright test --grep "@t41"
npx playwright test --grep "@t40|@t37|@t34"
```

The SQL-reader unit rows need `TEST_DB_HOST`/`TEST_DB_PORT` set (`psql` itself is mocked). N-41-01 runs under the harness command in the plan's section 14. Demo: set `MEDI_WISH_DEMO_DIR` to an absolute path outside the repository.

## Sanity (post-merge into `dev`)

Exactly **E2E-41-20** (Chrome and Edge), **N-41-01** (both halves) and **`npm run probe`** (e2e plan section 11); nothing else after the merge.

## Deviations while writing the specs

Recorded 2026-12-10:

- **Tracker locators.** The implementation plan (10.3, C15; pinned 2026-12-10 from `order-detail.html`) names the tracker section `orders.progress.label` "Progress" around `ol.progress` of five `li.progress-step` (`is-done`/`is-current`) with a visually hidden "done" or "current" word. `trackerUi.labelled` accepts the `ol` named "Progress" or the `ol` inside the region; step labels are read as each step's text, not a design class. A Placed Order marks step 1 current.
- **Fixture builders.** `outOrder`, `failedOrder`, `deliveredOrder` and `returnedOrder` take a placed fixture Order and a DeliveryPerson and assert their end state; names are the specs' own.
- **Shared helpers changed.** `answeredWhere` is exported, `deliveryUi.settle` checks a list answer against the API page, `countDispatchCommands` takes extra request kinds, and `expectInstant` is exported.
- **Same-person retry.** A retry that keeps the assignee writes no assignment row, so `assignmentRows` is unchanged then; a reassignment adds exactly one.
- **E2E-41-11(b) competing staff.** The plan has M and A both open failed P2; A records Returned through the API instead of a page, since only M's stale page is under test.
- **Staff failed-attempt dialog.** The plan pins its hint ("The next delivery person sees this note.") but not its title or note label, so the dialog is located by the hint and its single textbox.
- **Catalog fingerprint.** `catalogFingerprint` reads the Order's `products` rows (Sale Unit is a column); there are no stock, inventory or reservation tables yet.
- **N-41-01 fixture.** It uses a non-flagged product, so no approval step is needed, and finds the Order id through the Customer's own history.

## Verification

Each run records revision, date, commands and counts; environment blocks are kept separate from failures.

**Test-first authoring check, 2026-12-10, `ca5c69e` plus uncommitted test files.** No browser spec and no N-41-01 has run against a server (they must fail until the feature exists).

| Command (from `frontend`) | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55432 npx vitest run --project unit tests/deliveryOutcomeSupport.test.ts tests/dispatchSupport.test.ts tests/staffOrdersSupport.test.ts tests/orderHistorySupport.test.ts tests/manualReviewSupport.test.ts tests/guestOrdersSupport.test.ts tests/guestTrackingSupport.test.ts` | 7 files, 149 passed |

**Focused branch runs, 2026-12-10, `cbd7b7e`** (test cluster 55433, ports 18115/3115, throwaway `TEST_DB_*` role dropped afterwards; jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package` before the browser runs).

| Command | Result |
| --- | --- |
| `backend`: `.\mvnw.cmd -o -q test` | 1832 passed |
| `backend`: focused ITs `DeliveryOutcome*IT`, `Dispatch*IT`, `StaffOrder*IT`, `OrderNotification*IT`, `*MigrationIT` | 209 passed, 0 failed |
| `npx tsc --noEmit`; `npm run lint`; `npx vitest run --project unit` | clean; clean; 113 files, 2952 passed |
| N-41-01 through the `testApi.ts` harness: `npx vitest run --project integration tests/deliveryOutcomes.integration.test.ts && npm run probe` | 2 passed; `{"liveness":"up","readiness":"up"}` |
| `npx playwright test --grep "@t41"` (Chrome and Edge) | 27 passed, 5 skipped (the demo spec needs `MEDI_WISH_DEMO_DIR`; API specs are Chrome only) |
| Ticket 40 `dispatch*.spec.ts`, `accountOrdersPages`, `guestTrackingPages` (Chrome and Edge) | 35 passed, 2 failed, 5 skipped: E2E-40-21 expected an empty To deliver list after Try again although the test picks up Q earlier (test bug from the Ticket 41 edit); fixed in `e7dab42` and `npx playwright test tests/browser/dispatchA11y.spec.ts` rerun 2 passed |

**In-app browser walk-through, 2026-12-10, `e7dab42`** (synthetic data, test API and `next start` on 3115). DeliveryPerson: To deliver is the default; Delivered → "Marked delivered.", card leaves; Couldn't deliver with an empty note → "Write a short note.", with a note → "Failed attempt recorded."; no overflow at 375 px including the dialog. Moderator: Failed delivery tab lists the Order, History shows the note; Arrange retry preselects D1, switched to D2 → "Order sent out again."; Record return → "Return recorded." with no further controls. D2: Retry chip and "Previous attempt …" line; Delivered works. Customer: Delivered shows five done steps; Failed shows step 4 current with "Delivery attempt failed"; Returned shows the chip and no tracker; the note never appears; guest tracking matches. No console errors (only expected 401s from the short test token, each followed by a successful retry). Not run: E2E-41-30 demonstration (`MEDI_WISH_DEMO_DIR`).

**Post-merge sanity on `dev`, 2026-12-10, `fd2c798`** (merge of `456e6af`; jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`; test cluster 55433, ports 18115/3115).

| Command (from `frontend`) | Result |
| --- | --- |
| `npx playwright test tests/browser/deliveryOutcomeSmoke.spec.ts` (E2E-41-20, Chrome and Edge) | 2 passed |
| N-41-01 through the `testApi.ts` harness: `npx vitest run --project integration tests/deliveryOutcomes.integration.test.ts && npm run probe` | 2 passed; `{"liveness":"up","readiness":"up"}` |
