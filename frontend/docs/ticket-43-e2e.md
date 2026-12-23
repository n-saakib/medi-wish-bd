# Ticket 43 E2E and higher-level tests

Coordinate cancellation after dispatch and record the real outcome. Worktree `worktrees\ticket-43-transit-cancel`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `43-e2e-test-plan.md`; the behavior contract (routes, payloads, error order, copy, UI) by `43-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/43 - Coordinate cancellation after dispatch and record the real outcome/`, git-ignored). This page records what the files implement, the assumptions made where the plans are silent and the verification state.

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-43-01 to API-43-03 | [`cancellationRequestApi.spec.ts`](tests/browser/cancellationRequestApi.spec.ts.md) | exact projections against the C1 fixture, denied paths, the single-cause `409`/`400`/`415` matrix with R1 unchanged (Chrome only) |
| E2E-43-01 to E2E-43-06 | [`cancellationRequestPages.spec.ts`](tests/browser/cancellationRequestPages.spec.ts.md) | request, note, delivered-despite and Returned from Out; guest Returned; Failed then Returned; stale pages; invalid input; wrong actors |
| E2E-43-12 to E2E-43-14 | [`cancellationRequestRegression.spec.ts`](tests/browser/cancellationRequestRegression.spec.ts.md) | DeliveryPerson card races, double submit and lost answers for request and note, notes out of URLs, titles, storage, console and log |
| E2E-43-20 | [`cancellationRequestSmoke.spec.ts`](tests/browser/cancellationRequestSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-43-21 | [`cancellationRequestA11y.spec.ts`](tests/browser/cancellationRequestA11y.spec.ts.md) | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-43-30 | [`cancellationRequestDemo.spec.ts`](tests/browser/cancellationRequestDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-43-01 | [`cancellationRequest.integration.test.ts`](tests/cancellationRequest.integration.test.ts.md) | both halves of the Node failure path |

Helpers: [`cancellationRequestSupport.ts`](tests/browser/cancellationRequestSupport.ts.md), unit-checked by [`cancellationRequestSupport.test.ts`](tests/cancellationRequestSupport.test.ts.md); fixture [`cancellationRequestContract.json`](tests/fixtures/cancellationRequestContract.json.md). Edited for Ticket 43: [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md), [`dispatchSupport.ts`](tests/browser/dispatchSupport.ts.md), [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md) and the unit tests [`staffOrdersSupport.test.ts`](tests/staffOrdersSupport.test.ts.md), [`dispatchSupport.test.ts`](tests/dispatchSupport.test.ts.md), [`deliveryOutcomeSupport.test.ts`](tests/deliveryOutcomeSupport.test.ts.md), [`orderHistorySupport.test.ts`](tests/orderHistorySupport.test.ts.md). Every spec is tagged `@t43` and a task tag (`@t43-T5` to `@t43-T8`); cross-story tags follow plan section 9.

## Assumptions and deviations

- Copy argument names the plan does not pin are assumed in `cancellationRequestSupport.ts`: only `cancellationRequest.noteCount` takes an argument (`{count}`); every other C16 key is plain text.
- DOM assumed (see the support page): native dialogs; the reason choice is a radio group named "Who asked?"; the card is the nearest `section`, `article`, `aside`, `.card` or `.alert` around "Cancellation request"; coordination notes are list items; the card line is "{time} · {actor}" through `formatDateTime`; the DeliveryPerson **Delivered** button carries `btn-secondary` while a request is open; the request note field has no `maxlength` (501 characters can be typed); a note's error text is the textbox's accessible description; a reopened request dialog starts with no reason chosen; the queue chip is found in the All-tab row.
- API-43-03 gets its stale-version case from a note sent with an old version on an Order that has an open request, because a stale request would also trip the one-request-per-Order rule.
- E2E-43-02 records its request through the `requestedOrder` builder (the UI path is covered by E2E-43-01 and 03). The stale **Delivered** press in E2E-43-12 is expected to answer `409` both times (`delivery.changed` then `delivery.alreadyUpdated`).
- Every spec opens the staff detail through the one exported `openRequestDetail` (`cancellationRequestSupport.ts`, built on `openStaffDetail`, network idle first, with a `cancellationRequest` expectation) instead of `openDispatchDetail`, which cannot take one; widening it later would replace this helper.
- E2E-43-14 and the demo go slightly beyond the plan: a markup note for both notes, the reason text and a `requestKeysIn` scan of the customer, guest and delivery answers.
- The U-F7 production contract checks exist with the implementation (2026-12-14), now in the `Contract examples` tests of [`staffOrders.test.ts`](tests/staffOrders.test.ts.md), [`orders.test.ts`](tests/orders.test.ts.md) and [`deliveryOrders.test.ts`](tests/deliveryOrders.test.ts.md); the e2e commit shipped only the fixture.
- Single worker: the fingerprints include global table counts, so cases assume no other test writes those tables meanwhile.
- Existing specs that read the widened helpers (`queueItemKeys`, `staffDetailKeys`, `deliveryItemKeys`, `cancellationOptionsFor`) go red until the backend and frontend land (plan section 12, C18). The frontend implementation widened `fakeApi.ts` and the Ticket 41 and 42 contract fixtures (2026-12-14).

## Expected red before the feature landed (historical)

These statements held for the test-first commit and no longer describe the tree; the 34 copy keys now exist (35 with `noteCheckInput`, added in code review round 2).

- Every browser spec and N-43-01 half 2 fail at their first positive control (no **Record cancellation request**, the new routes answer `404`); N-43-01 half 1 fails until the route answers `401`.
- `cancellationRequestSupport.test.ts`: "finds every messages/en.json key" fails with `MISSING_MESSAGE` for the 34 Ticket 43 keys until they exist.
- Existing browser specs and the production unit tests that use the widened fixtures go red until the projections carry the new keys.

## Commands

From `frontend/`: `npx tsc --noEmit`, `npx eslint tests --max-warnings 0`, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit tests/cancellationRequestSupport.test.ts tests/staffOrdersSupport.test.ts tests/dispatchSupport.test.ts tests/deliveryOutcomeSupport.test.ts tests/orderHistorySupport.test.ts tests/cancellationSupport.test.ts tests/guestTrackingSupport.test.ts`, `npx playwright test --list --grep @t43`. Browser specs run against ports 18115/3115 through the shared harness (see `focused-test-runs`); the demo needs `MEDI_WISH_DEMO_DIR` set to an absolute path outside the repository.

## Verification

Written test-first on 2026-12-14 (worktree on `7e024fef` plus uncommitted changes); the red state it recorded (one failing copy-key check, 34 missing keys) ended when the frontend landed.

### Focused record, 2026-12-14, `7897f8a6` (specs at `faeac7ad`)

Packaged jar, PostgreSQL 18 on 55433, `next start`, port shift 430 (API 18545, frontend 3545) because 18115/3115 were busy; the shift was reverted before commit.

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npx eslint` | clean |
| Focused Vitest (unit and integration, 37 files) | 1373 passed |
| Full unit project (131 files) | 3781 passed |
| `npx playwright test --grep @t43` (Chrome, Edge) | 25 passed (14 + 11); the first run failed one queue-row assertion, fixed in `faeac7ad` (the chip sits inside the status cell) |
| N-43-01 | 2 passed |
| Cumulative `@t41\|@t38\|@t42\|@t35\|@t39` | 149 passed, 25 skipped (Chrome-only cases on Edge), 0 failed |
| `npm run probe` | liveness and readiness up |

### In-app browser walk-through, 2026-12-14, `faeac7ad`

Synthetic actors and Orders on the same harness. Passed:

- **Moderator, Out for delivery without a request:** only **Record cancellation request** is offered. The dialog has the "Who asked?" radio group with no default, an empty note shows "Enter the note." on blur, and Save stays disabled until the form is valid.
- **Moderator, recording a request:** the request is recorded and the status stays Out for delivery. The card shows the reason, note, time and actor, and **Record return** appears. A coordination note is listed under Coordination.
- **Queue:** the All view shows "Cancel requested" on the flagged Order only.
- **Failed delivery Order:** the header offers Arrange retry, Record return and Record cancellation request (last). After recording, the card reads "Then arrange a retry or record the return."
- **Delivery person:** the card shows the **Cancel requested** chip instead of Out for delivery, plus the warning. Its **Delivered** button is `btn-secondary`, while an Order without a request keeps `btn-primary`. Confirming delivery reads "Marked delivered."
- **Moderator, after that delivery:** the card reads "Delivered despite the request.", **Add coordination note** is gone and the notes stay listed.
- **Guest Order with a store-caused request:** `/track` shows "We’re trying to stop your parcel…" without the staff note. Record return gives Returned, the card reads "Parcel returned to the store." and the dispatched contents are kept. The guest view then shows Returned with no request line.
- **Customer:**
  - The Failed Order with an open request shows the same line, with no staff note.
  - An Out Order without a request keeps "To cancel now, contact Medi Wish support."
  - The delivered Order shows no request line.
- **Console:** no errors on the customer pages. The 401 and 403 errors in the staff tab came after an intentional sign-out revoked that session.

Environment block: in the in-app browser pane, a full-page navigation or a token-expiry refresh lost the refresh cookie (`/api/auth/refresh` answered 204 without a cookie), which redirected to sign-in. The same happened on an existing Ticket 38 page, and the same flows pass in Playwright. The walk-through therefore ran with a temporary 30-minute access token in `tests/browser/testApi.ts`, moved only through in-app links, and reverted the edit before commit. A 375 px check was not repeated in the pane; `cancellationRequestA11y.spec.ts` covers it.

## Frontend implementation (2026-12-14)

The UI builds to these assumptions: the dialogs are native `<dialog>`s with the reason as a radio group (legend "Who asked?", no default); the card is a `section` (class `alert alert-warn request-card` while open, `card card-pad request-card` once an outcome exists) with the `h2` "Cancellation request", a reason line, a note line, the by-line "{time} · {actor}" ("Staff" for a deleted user) and, when notes exist, an `h3` "Coordination" and a `ul` of `li`; the queue chip is a `chip chip-warn` after the status chip; the DeliveryPerson card replaces its chip with `chip chip-warn` and adds a warn alert. Unit results are in the frontend verification of the implementation ticket; the Playwright specs were not run here (they need the backend; environment, not a test failure).

### After merging `dev` (Ticket 36), 2026-12-14, `88fd816b`

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npx eslint src tests` | clean |
| Unit project (131 files) | 3907 passed, after adding `payment.refunded` to the customer contract fixture |
| `npx playwright test --grep "@t43\|@t36"` (Chrome, Edge; port shift 430) | 48 passed, 10 skipped, 0 failed |

### Post-merge sanity on `dev`, 2026-12-14, `980b5585`

Main checkout, jar packaged there, default ports 18115/3115: E2E-43-20 2 passed (Chrome, Edge), N-43-01 2 passed, `npm run probe` liveness and readiness up.
