# Ticket 35 E2E and higher-level tests

Submit and review refund obligations without sending money. Worktree `worktrees\ticket-35-refund-requests`, branch `ticket-35-refund-requests`. **Status: written test-first on 2026-12-13 and run green against the server the same day (see Verification).**

**Authority.** The case content, ids, tags and commands are owned by the ticket's `35-e2e-test-plan.md`; the behavior contract (routes, payloads, error codes, copy) by `35-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/35 - Submit and review refund obligations without sending money/`). On any conflict the implementation plan wins and this page is updated. Backend ITs live under `backend/` and are documented there.

## Cases and specs

| Case | Spec | Tags (all also `@t35`) | Proves |
| --- | --- | --- | --- |
| API-35-01 | [`refundsApi.spec.ts`](tests/browser/refundsApi.spec.ts.md) (Chrome only) | `@t35-T5 @cross-33-35 @cross-34-35 @cross-42-35` | exact customer and staff refund shapes through request, repeat, approval and an excess; versions, notices and collected money as planned; reads change no table |
| API-35-02 | `refundsApi.spec.ts` | `@t35-T5 @cross-30-35 @security` | a guest asks with the cookie and CSRF; no cookie `401`, no CSRF `403`; no password in an answer or the log |
| API-35-03 | `refundsApi.spec.ts` | `@t35-T5 @security` | the refusal matrix: uncollected, other owner, bad bodies and bounds, stale, wrong roles, self-review, void after approval |
| E2E-35-01 | [`refundsPages.spec.ts`](tests/browser/refundsPages.spec.ts.md) | `@t35-T5 @cross-26-35 @cross-33-35 @cross-34-35 @cross-42-35` | a Customer asks; M approves part of it from the Refunds tab; both see it after a reload; money and version as planned; no "Refunded" |
| E2E-35-02 | `refundsPages.spec.ts` | `@t35-T5 @cross-08-35 @cross-30-35` | a guest asks through tracking; an Admin rejects with a reason; the guest asks again |
| E2E-35-03 | `refundsPages.spec.ts` | `@t35-T5 @cross-30-35 @cross-34-35 @cross-41-35` | nothing to refund shows no controls; an empty or long reason sends nothing; the API answers `409` |
| E2E-35-04 | `refundsPages.spec.ts` | `@t35-T5 @regression @cross-42-35` | recording excess opens a pending excess request |
| E2E-35-05 | `refundsPages.spec.ts` | `@t35-T5 @cross-42-35` | voiding a mistaken excess withdraws its request |
| E2E-35-16 | `refundsPages.spec.ts` | `@t35-T5 @cross-30-35 @cross-42-35` | the earlier-rejection line |
| E2E-35-10 | [`refundsRegression.spec.ts`](tests/browser/refundsRegression.spec.ts.md) | `@t35-T6 @regression @cross-25-35` | two tabs and repeats give one request; nothing moves collected money |
| E2E-35-11 | `refundsRegression.spec.ts` | `@t35-T6 @security @cross-03-35 @cross-08-35 @cross-45-35` | wrong owners and roles, a regenerated guest password and a demoted Moderator decide nothing |
| E2E-35-12 | `refundsRegression.spec.ts` | `@t35-T6 @concurrency` | the stale second staff page cannot decide again |
| E2E-35-13 | `refundsRegression.spec.ts` | `@t35-T6 @recovery` | double submit, lost answers and a stale page |
| E2E-35-14 | `refundsRegression.spec.ts` | `@t35-T6 @security` | reasons and amounts stay out of URLs, titles, storage, console and logs |
| E2E-35-15 | `refundsRegression.spec.ts` | `@t35-T6 @security @cross-08-35 @cross-34-35` | no self-review (`403`, the muted line) |
| E2E-35-20 | [`refundsSmoke.spec.ts`](tests/browser/refundsSmoke.spec.ts.md) | `@t35-T7 @smoke` | smoke (Sanity) |
| E2E-35-21 | [`refundsA11y.spec.ts`](tests/browser/refundsA11y.spec.ts.md) | `@t35-T7 @a11y @compat` | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-35-30 | [`refundsDemo.spec.ts`](tests/browser/refundsDemo.spec.ts.md) | `@t35-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-35-01 | [`refund.integration.test.ts`](tests/refund.integration.test.ts.md) | Vitest `integration` | under the harness the account refund from request to sent, the guest request with its CSRF refusal, and the excess request and its withdrawal; the anonymous `401` and the role refusals are now `RouteAccessIT` |

Helpers: [`refundSupport.ts`](tests/browser/refundSupport.ts.md), unit-checked by [`refundSupport.test.ts`](tests/refundSupport.test.ts.md). Edited for Ticket 35: [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md) (the Refunds tab, `?refund=PENDING`, the refund keys on every staff `payment` with a no-request default), [`codCollectionSupport.ts`](tests/browser/codCollectionSupport.ts.md) (an optional `refund` check) and [`staffOrdersSupport.test.ts`](tests/staffOrdersSupport.test.ts.md).

## Isolation rules

- Every DeliveryPerson is fresh (`deliveryPerson`) and staff queues are global, so Orders are found by Tracking Number; the Refunds tab is paged and global, so `findRefund` reports the page and `showRefundRow` selects it. Every refusal has a positive control and is sent at the current version with one cause.
- No bare `page.reload()` or `page.goto()`: `settledGoto`, `openCustomerOrder`, `reloadGuestOrder`, `openCollectionDetail` and `queueUi` wait for the network first.
- No Tracking Number, id, password, mobile, address, name, amount or reason in a title, assertion message or demo line. Amounts and reasons are compared as booleans; reasons are `Synthetic: ... <6 hex>`. E2E-35-14 uses amounts with at least three integer digits so a log match cannot be a coincidence.
- E2E-35-11 demotes a fresh Moderator, never the shared one.

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/refundSupport.test.ts tests/staffOrdersSupport.test.ts
npx playwright test --project=chrome --grep "@t35-T5"
npx playwright test --project=chrome tests/browser/refundsApi.spec.ts
npx playwright test --grep "@t35"
npx playwright test --grep "@t42|@t41|@t34"
```

The SQL-reader unit rows need `TEST_DB_HOST`/`TEST_DB_PORT` set (`psql` itself is mocked). N-35-01 runs under the harness command in [`browser/testApi.ts`](tests/browser/testApi.ts.md#running-the-other-live-checks). Demo: set `MEDI_WISH_DEMO_DIR` to an absolute path outside the repository.

## Sanity (post-merge into `dev`)

Exactly **E2E-35-20** (Chrome and Edge), **N-35-01** (all cases) and **`npm run probe`**; nothing else after the merge.

**Post-merge sanity, 2026-12-14, `dev` at `0ec53ac4`** (tree identical to the branch; jar current; test API on cluster 55433, ports 18115/3115 unshifted; harness roles and schemas dropped at teardown):

| Command (from `frontend`) | Result |
| --- | --- |
| `npx playwright test tests/browser/refundsSmoke.spec.ts` (E2E-35-20) | 2 passed (Chrome and Edge) |
| `npx vitest run --project integration tests/refund.integration.test.ts` (N-35-01, inside the `startTestApi` harness) | 4 passed |
| `npm run probe` | liveness up, readiness up |

## Deviations while writing the specs

Recorded 2026-12-13:

- **Red-expected cases.** Everything fails until the feature exists; N-35-01's Bearer-less POST gets the CSRF `403` until the routes are exempted.
- **Refunds copy (confirmed in T3, 2026-12-13).** The implementation plan fixes the tab label, not its caption or empty text. The proposals were adopted verbatim and are now in `staffOrders.caption.REFUNDS` ("Orders with a refund request to review, longest-waiting request first") and `staffOrders.empty.REFUNDS` ("No refund requests are waiting for a decision."). No spec pins them: E2E-35-21 asserts only a non-blank caption, and the unit test of the list pins both.
- **API specs.** API-35-01 to 03 (`refundsApi.spec.ts`) were added later the same day, also test-first and not run against a server. The self-review row uses the Moderator who placed the Order for S and a second Moderator for the positive control.
- **Shared 42 builders widened first** (plan section 12, first bullet; section 13 step 1; review round 1). `paymentKeys`/`paymentKeyOrder` carry the six A7 keys and `expectPayment` requires them on every staff `payment`, with a no-customer-request default (see [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md)). **Expected red:** every earlier ticket's browser spec that reads a staff detail (`@t34`, `@t37`, `@t40`, `@t41`, `@t42`, `@t52` and the other staff-detail suites of section 12) fails on the missing keys until the feature lands; that is the test-first state, not a regression. The Ticket 42 steps that void an excess record, or record again after one, pass an explicit `refund` expectation (code review round 2): the withdrawn `COLLECTION_EXCESS` entry decided by the voider, and after a re-record with excess also the new pending excess request. They are `codCollectionPages.spec.ts` (the ten-times void, the re-record and its reload), `codCollectionDemo.spec.ts` step 6 (void, then re-record with ৳4.00 excess) and `codCollectionRegression.spec.ts` E2E-42-15 (the markup void).
- **Unverified UI assumptions.** Where the refund section sits, the polite status wording, whether the chip takes focus and the shape of a withdrawn entry are assumptions from the implementation plan; the T3 implementer may adjust the locators in `refundSupport.ts`.
- **Code review round 4.** The Refunds-tab order check now compares in page order and includes Failed messages; the polite-announcement steps match the exact notice text. `staffDetailUi.reviewChip` is scoped to the header chips so a decided refund's "Approved"/"Rejected" chip cannot cause a strict-mode clash. The Ticket 42 tab-order check in `codCollectionA11y.spec.ts` keeps its pre-existing order-blind form.
- **Helpers beyond the plan.** `outlivedRequest`, `openCustomerOrder`, `reloadGuestOrder`, `trackWithRefund`, `showRefundRow`, `absentFromRefunds` and `excessOver`; `outlivedRequest`, `trackWithRefund` and the page helpers have no unit tests.

## Verification

**Test-first authoring check, 2026-12-13, `6bfbe8aa` plus uncommitted test files.** No browser spec and no N-35-01 has run against a server (they must fail until the feature exists).

| Command (from `frontend`) | Result |
| --- | --- |
| `npm run typecheck` | clean |
| `npm run lint` | clean (max-warnings 0) |
| `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npm test` | 121 files, 3333 passed |

**API specs added, 2026-12-13, after `cab36d46`.** `refundsApi.spec.ts` was written test-first and not run against a server. From `frontend`: `npm run lint` clean, `npm run typecheck` clean, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npm test` 121 files, 3333 passed.

**Review round 1 fixes, 2026-12-13, after `a3d172ed`.** The shared staff `payment` widening, N-35-01's excess note and same-entry check, and the E2E-35-01, 11, 13e, 14, 21 and 30 corrections; still not run against a server (no Playwright run). From `frontend`: `npm run lint` clean, `npm run typecheck` clean, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npm test` 121 files, 3334 passed.

**Focused browser and Node runs, 2026-12-13, `02934b56`** (branch at `adc05faa` plus the fix commit; jar rebuilt from `da464b32`; test API on cluster 55433, ports 18115/3115 unshifted; `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 PSQL=...psql.exe`; the harness's `mw_browser_*` roles and schemas dropped at teardown, none left).

| Command (from `frontend`) | Chrome | Edge |
| --- | --- | --- |
| `npx playwright test --grep "@t35"` | 17 passed, 1 skipped (demo) | 14 passed, 4 skipped (demo; API specs Chrome-only) |
| `npx playwright test --grep "@t30\|@t33\|@t37\|@t40\|@t41\|@t42\|@t52"` | 104 passed, 7 skipped | 86 passed, 25 skipped |
| `npx playwright test tests/browser/privacy.spec.ts tests/browser/staffRoles` | 60 passed | 60 passed |

Node, inside the `startTestApi` harness command of [`testApi.ts`](tests/browser/testApi.ts.md#running-the-other-live-checks): `npx vitest run --project integration` over N-35-01 (`refund`), N-42-01, N-52-01, N-41-01, N-40-01, N-37-01 and N-34-01 7 files, 16 passed (before and after the fixes); `npm run probe` `{"liveness":"up","readiness":"up"}`. `npm run lint` and `npm run typecheck` clean; `npx vitest run --project unit tests/refundSupport.test.ts tests/staffOrdersSupport.test.ts` 2 files, 84 passed.

Test defects found by the first run, fixed in `02934b56`: every `@t35` case failed on `Order detail keys` because `expectCustomerDetail`/`expectTrackedDetail` removed `payment` before the shared key checks that now list it (31 failed); E2E-35-11 navigated straight after an unwaited sign-in (steps 1 and 3) and regenerated G's password at the Order version instead of credential version 1 (step 4). No product defect found.

### Focused runs after the Ticket 38 merge

2026-12-13 to 2026-12-14, merge commit `aec68bbe` plus the fix `0c146db7` (the backend fix `4dde286a` does not touch the frontend). Jar rebuilt from the merged tree (SHA-256 `5C6626093751D8BAE982791CE503E3A4827D9A24DBE9FB6332B21E6F85A48FC8`); test API on cluster 55433, ports 18115/3115 unshifted; `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 PSQL=...psql.exe`; the harness's `mw_browser_*` roles and schemas were dropped at each teardown (none left). Run from `frontend`.

| Command | Chrome | Edge |
| --- | --- | --- |
| `npx playwright test --grep "@t35\|@t38"` (first run, before the fix) | `@t35` 17 passed, 1 skipped; `@t38` 9 passed, 8 failed, 1 skipped | `@t35` 14 passed, 4 skipped; `@t38` 6 passed, 8 failed, 4 skipped |
| `npx playwright test --grep "@t38"` (after the fix) | 17 passed, 1 skipped | 14 passed, 4 skipped |
| `npx playwright test --grep "@t30\|@t33\|@t37\|@t40\|@t41\|@t42\|@t52"` | 104 passed, 7 skipped | 86 passed, 25 skipped |
| `npx playwright test tests/browser/privacy.spec.ts tests/browser/staffRoles` | 60 passed | 60 passed |

Skips are the demos (no `MEDI_WISH_DEMO_DIR`) and the Chrome-only API specs on Edge. Node, inside the `startTestApi` harness command: `npx vitest run --project integration` over N-35-01, N-38-01, N-34-01, N-37-01, N-40-01, N-41-01, N-42-01 and N-52-01 (8 files): 18 passed; `npm run probe` `{"liveness":"up","readiness":"up"}`. After the fix: `npm run lint` and `npm run typecheck` clean; `npx vitest run --project unit tests/refundSupport.test.ts tests/staffOrdersSupport.test.ts tests/cancellationSupport.test.ts` 3 files, 94 passed.

One test defect, fixed in `0c146db7`: eight Ticket 38 cases (E2E-38-03, 04, 05, 11, 12, 13, 20, 21, on both browsers) failed because `detailUi(page).chip` (narrowed to `.row-between:has(h1) > .chip` in Ticket 35's review round 3) cannot see the status chip once Ticket 38 wraps the chip and the cancel action in one `div.row`. The locator is now `.row-between:has(h1) .chip`; the refund block's chip still sits outside the header row, so the check stays strict. No product defect, no merge mistake and no flakiness found; every `@t35` case passed on the first run.
### In-app browser walk-through, 2026-12-14, `9c2478e5`

Synthetic data seeded by a temporary harness spec (deleted afterwards, never committed) on a run-owned role and schema of cluster 55433. Merged branch (Ticket 38 included); jar rebuilt after the merge; API on 18115 and `next start` on 3115, both unshifted. Everything passed and no fix was needed.

- **Customer:** a collected Order shows Paid ৳36.25 and **Request a refund**. The dialog has no amount field. An empty reason gives "Write what went wrong.". With a reason: "Refund request sent.", "Refund requested" and "Your reason: …", and no second button. The excess Order shows Paid ৳40.25 and "Refund requested" with no reason line.
- **Moderator:** the Refunds tab has its caption and lists three requests, longest-waiting first. Their own Order shows "Another staff member must decide refunds on your own order." in place of Review refund (Q13 b).
- **Moderator approves part of a request:** Approve at ৳40.00 gives "Enter no more than ৳36.25.". At ৳26.25 the button reads "Approve ৳26.25", then "Refund approved.". The page shows Open refund ৳26.25 and Refundable now ৳10.00, and the entry has its decision line and the staff reason. In Payment, Void is replaced by "Void isn't available while a refund is approved against this cash."
- **Moderator rejects the excess request:** the excess review prefills ৳4.00 (cap ৳40.25). Reject shows "The customer will see this reason." and the button "Reject request", then "Refund request rejected.".
- **Admin:** sees Review refund on the Moderator's Order and rejects it.
- **Customer, after the decisions:** "Refund approved · ৳26.25, not sent yet", and on the excess Order "Refund not approved" with "Our reason: …" and **Request a refund** offered again.
- **Guest:** tracking shows Paid and Request a refund; the submit shows "Refund requested" and "Refund request sent.".
- **Layout and console:** at 375 px the staff detail has no horizontal overflow. The console had only the expected 401s from signed-out page loads.
- **Cleanup:** after teardown no `mw%` role was left and ports 18115/3115 were free.
