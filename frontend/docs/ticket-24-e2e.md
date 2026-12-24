# Ticket 24 E2E development contract

Account cart and merge of a guest cart at sign-in, branch `ticket-24-account-cart` based on `d2840bb`. The browser tests were written first (T1, `8f725e8`) and ran red; the feature followed in `08fb043` and the specs are green (see Verification). The branch was merged into `dev` as `75f446f` on 2026-12-06 and then removed; push and deployment are separate.

## Accepted behavior

A signed-in Customer's cart is stored with the account (`/api/user/me/cart`) and is the same on every device. At sign-in, registration or a restored session a guest cart in the tab is merged once into the account cart (`POST …/merges` with the stored `mergeId`): quantities add up and stop at 99, the cart fills to 50 lines and the rest are listed, Products no longer sold are not merged, and a repeated merge with the same id changes nothing. The guest key is then removed; after sign-out the tab holds an empty guest cart and the account cart stays. Each edit is an absolute, repeatable line command sent one at a time. A closing account can read its cart and cannot change it. A guest sees **Sign in to save your cart** on `/cart`. Checkout and delivery are later tickets.

## Coverage by acceptance and task

Ticket 71 merged the account cart browser specs into [`accountCart.spec.ts`](tests/browser/accountCart.spec.ts.md) and [`accountCartRecovery.spec.ts`](tests/browser/accountCartRecovery.spec.ts.md). Every case carries `@t24`.

| Case | Covers | Tags | Projects |
| --- | --- | --- | --- |
| E2E-24-01, 03, 06, R-1 | Merge at registration and sign-in, sum once, reload, token refresh, sign-out | `@t24-T5`, `@t24-T6`, `@smoke`, `@regression` | both |
| E2E-24-02 | Account cart on every surface, nothing in web storage | `@t24-T5` | Chrome |
| R-2, R-4 | Nothing leaks to the next Customer or after an ended session | `@t24-T6`, `@security`, `@regression` | both |
| R-3 | Duplicated tab replays the merge; two tabs both merge | `@t24-T6`, `@regression` | both |
| E2E-24-04 | Capped, unavailable, full-cart and changed-price notices | `@t24-T5` | both |
| E2E-24-05 | One live region, 320 and 1280 px | `@t24-T5`, `@t24-T7`, `@a11y` | both |
| E2E-24-05 | Price change announced once; deactivated Product | `@t24-T5` | Chrome |
| E4 | **Add** while the session is restoring is merged | `@t24-T6`, `@regression` | Chrome |
| E2E-24-07 (`accountCartRecovery.spec.ts`) | Failed read, merge and update; lost merge answer | `@t24-T5`, `@t24-T7`, `@a11y`, `@regression` | Chrome |
| E2E-24-08 (`accountCartRecovery.spec.ts`) | Closing account is read only; a guest cart waits | `@t24-T5`, `@t24-T7`, `@a11y`, `@security` | Chrome |
| Blocked storage (`accountCartRecovery.spec.ts`) | Guest add, merge and account cart without `sessionStorage` | `@t24-T7`, `@a11y`, `@compat` | both |

The API contract (E2E-24-09), concurrency, log rules and stale answers (S-2, E13, Rec-4) are proved by backend and unit tests. The helpers are [`cartSupport.ts`](tests/browser/cartSupport.ts.md), unit-tested by [`cartCheckoutHelpers.test.ts`](tests/cartCheckoutHelpers.test.ts.md).

The first browser tests each had a positive control that holds only once the feature exists (a `200` account-cart answer, a merge request, storage `v: 2`), so a refusal alone could not pass.

## Commands

```powershell
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t24"
npx playwright test journey.spec.ts cart.spec.ts
npx vitest run --project unit tests/cartCheckoutHelpers.test.ts
npx tsc --noEmit
npx eslint tests --max-warnings 0
```

The browser run needs `backend/target/medi-wish.jar` and the test cluster; see [`testApi.ts`](tests/browser/testApi.ts.md). When another checkout's run holds 18115/3115, set `$env:MEDI_WISH_TEST_PORT_SHIFT='100'` first to run on 18215/3215 (and 3216–3218) instead.

## Verification

Recorded 2026-12-05 at revision `d2840bb` plus the uncommitted test changes, before any feature code.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | passed |
| `npx eslint tests --max-warnings 0` | passed |
| `npx vitest run --project unit tests/cartSupport.test.ts` | 21 of 21 passed |
| `npx playwright test --list --grep "@t24"` | 84 tests in 6 files |
| `npx playwright test --project=chrome accountCart cartRegression.spec.ts:132 journey.spec.ts cartPages.spec.ts:43` | red as intended: 43 of 43 failed (40 Ticket 24 tests and the 3 updated earlier tests) |
| `npx playwright test --project=chrome accountCartRegression.spec.ts:410 accountCartRegression.spec.ts:451 accountCartApi.spec.ts:426` | red as intended: 3 of 3 failed (E4 and E13, added after the first run, and the corrected route test) |

Failure reasons, all from the missing feature: the account-cart routes answer `401` (or `403` from the CSRF filter for the merge), no merge or cart read follows sign-in, the `cart_lines` and `cart_merges` tables do not exist, guest storage is still `v: 1` without a `mergeId` and keeps its key after sign-in, the sign-in prompt is absent, and the journey sees no cart read. The run found two test defects, both fixed: response waits without a bound ran to the test timeout (now 30 s), and the route test expected only `404` or `405` outside the exact routes, where the existing deny-all rule answers `401` and the CSRF filter `403` with its `XSRF-TOKEN` cookie. Microsoft Edge was not run; the full two-browser and cumulative runs belong to the green run after T2–T5.

### Green run after the feature

Recorded 2026-12-05 at revision `8f725e8` plus the uncommitted Ticket 24 implementation, on Chrome and Microsoft Edge.

| Check | Result |
| --- | --- |
| `npx playwright test accountCart cart storefront homeOffers search matrix journey privacy addresses` (both projects) | 1,698 passed, 12 failed, 12 skipped; every failure was a test defect, fixed below |
| `npx playwright test accountCart cart storefront homeOffers search catalogUi` (after the first fix) | 1,707 passed, 3 failed: two were E4, failing because of a product change that broke the accepted behavior (reverted), and one was the E2E-24-04 reload timing (fixed below) |
| `npx playwright test accountCart catalogUi` (after both fixes) | 124 of 124 passed |
| `npm run verify` | passed: 71 files, 1,736 unit tests, lint, types and build |
| Backend `.\mvnw.cmd -o verify`, with the T6 ITs added (`AccountCartRegressionIT`: R-1, S-1–S-4, Rec-2, Rec-3; `ConcurrentAccountCartIT`: C-2 a–c, C-3/IT-12) | BUILD SUCCESS: 1,378 unit tests and 531 ITs, 0 failures, 1 skipped (the usual `DependencyCompatibilityIT`) |

Test defects that were fixed:

- **Pager collision:** a category named "Next …" also matched the loose `Next` pager locator in `catalogUi` (8 failures). It is now named "Handover …".
- **Pressing too early:** account-mode **Add** and the header count after a reload were checked before that page load's account-cart read had answered. Until the session restores, **Add** is a guest control, so the press became a merged guest line, which E4 accepts. These checks now wait through `loadWithAccountCart`.
- **Unrelated answer:** the E2E-24-08 merge wait matched an unrelated `POST`. It now waits on `isCartMerge` and `isCartRead`.
- **Lost answer in the replay test:** the E2E-24-07 replay test held the merge answer across a navigation. It now drops the answer after the server has applied the merge (`loseAccountCartAnswer`).

Manual check in the in-app browser, against the test API and site. Seeded with synthetic data through a temporary harness spec, which was then deleted.

1. A guest added four Products, then one of them was deactivated.
2. Sign-in as Customer K merged the cart: a sum, a cap at 99 with its notice, and an unavailable Product named and not added. The guest cart was removed and the header showed 3.
3. A reprice showed "now ৳40.00 (was ৳30.00)". **+** saved to the database, and seen prices updated.
4. Sign-out left an empty guest cart.
5. On a closing account, the cart was read-only with its notice, and **+** changed nothing in the database.
6. Customer L, signed in on the same tab, saw an empty cart and none of K's lines.

### Final cumulative run

Recorded 2026-12-05/06 at `08fb043` plus the T5/T7 test additions and the fixes below, on Chrome and Microsoft Edge.

| Check | Result |
| --- | --- |
| `npx playwright test` (full, 1,722 tests) | 1,709 passed, 1 failed, 12 skipped (opt-in demos). The failure was a test defect in E2E-24-07, fixed below. |
| The six `accountCart*.spec.ts` files, `--repeat-each 3` | 252 of 252 passed |
| `cartPages`, `cartRegression`, `cartSmoke`, `cartA11y`, `journey`, `catalogImportUi` | 132 of 132 passed |
| `npm run test:integration` and `npm run probe` against the test API | 14 files, 24 passed; probe up |
| Backend `verify` and `-Pcompatibility verify` | 1,378 unit and 535 ITs each, 0 failures |

More test defects, fixed in test code only:

- **A read from the previous page.** `loadWithAccountCart` accepted any cart read answered during the load. A read sent by the previous page could count, so **Add** was pressed before the new page was ready. It now checks the new document's own Resource Timing.
- **A late answer.** In E2E-24-02 the row commits before its answer reaches the browser. The test now waits for the first Product-page answer before it watches for the summed command.
- **An early press.** The E2E-24-08 card step now waits for the cart read.

A second full run was stopped partway because its test code changed mid-run. A focused run that started inside the Ticket 16 midnight guard window (17:55–18:05 UTC) was refused and rerun at 18:06 UTC. No uninterrupted full run was done after the last `loadWithAccountCart` change; that helper is used only by the Ticket 24 specs, which passed three times above.

### Account state in the cart read

Recorded 2026-12-06 on branch `ticket-24-cart-account-state` (from `9507db5`) plus the uncommitted change, with `MEDI_WISH_TEST_PORT_SHIFT=100` (API 18215, site 3215) because another checkout's run held the default ports.

| Check | Result |
| --- | --- |
| Red before the change: the frontend units for the new state | 4 failed as intended |
| Frontend focused units, `npx tsc --noEmit`, `npx eslint` | 70 passed (store, projection, support); `testApi.test.ts` 77 passed with the shift unset and with `100`; types and lint passed |
| Backend cart units | 43 passed |
| `AccountCart*IT` and `ConcurrentAccountCartIT` | 32 of 32 passed, after updating IT-11's statement count (4 to 5) and the S-4 closing read to the new field |
| `accountCart cartPages cartRegression cartSmoke cartA11y journey`, Chrome and Edge | 142 of 142 passed (21.2 min) |

Manual check in the in-app browser, seeded through a temporary harness spec that was then deleted: a closing Customer with one line (quantity 2) and no guest cart signed in and opened `/cart`. The read answered `accountState: CLOSURE_REQUESTED`, the closing notice showed at once, the controls were `aria-disabled`, and pressing **+** sent no command. After the row was set back to `ACTIVE` with SQL and the page was reloaded, the notice was gone, and **+** sent a `PUT` (`200`) and stored quantity 3.

The change was merged into `dev` as `2f35477` (commits `74b1044` and `db71e9f`), and the cumulative run was done on `dev`, with the port shift at 100.

| Check | Result |
| --- | --- |
| Backend `.\mvnw.cmd -o verify` at `2f35477` | BUILD SUCCESS: 1,416 unit tests and 574 ITs, 0 failures, 1 skipped (the usual `DependencyCompatibilityIT`) |
| `npm ci` and `npm run verify` at `2f35477` | passed: 76 files, 1,903 unit tests, lint, types and build |
| `npm run test:integration` and `npm run probe` at `2f35477` | 15 files, 26 passed; probe up |
| `npx playwright test` (full, 1,772 tests, Chrome and Edge) at `2f35477` | 1,037 passed, 721 failed, 14 skipped (opt-in demos), in 4.6 h |
| `npx playwright test --last-failed` at `11be801` | 721 of 721 passed (40.3 min) |
| `accountRecovery storefrontRegression homeOffersRegression` at `11be801` (changed by Ticket 07 commits merged meanwhile) | 74 passed, 2 skipped |
| `tests/storefrontSupport.test.ts tests/AccountRecoveryForm.test.tsx` at `11be801` | 37 of 37 passed |

The 721 failures came in waves, with whole 15-minute windows failing. The machine was short of memory and other checkouts' runs overlapped this one. 545 of the failures were sign-ins that stayed on `/sign-in`, while the API answered no error. They all passed on the rerun, which ran without that load. No uninterrupted green full run exists for this revision.

## Open points

- **Closing state before a refused write (resolved).** Accepted 2026-12-06 and now built: the cart response carries `accountState` (`ACTIVE` or `CLOSURE_REQUESTED`), so a closing account that signs in without a guest cart shows the closing alert and disabled controls on first opening `/cart`, as plan 4.8 describes. The direct case had its own browser test then; since Ticket 71 it is covered by `tests/accountCartStore.test.ts`, and E2E-24-08 keeps the mid-visit case. After a new page load the mid-visit test's card and Product page steps now refuse in the browser (no `409`); the `409` path from those controls stays covered by unit tests. Deploy the backend before the frontend: the frontend rejects a cart answer without `accountState`.
- **Pinned where the plan is silent:** a visibility change causes a new read (`tests/useCart.test.tsx`); the header count is 0 and cards show no stepper while the account cart is loading or its read failed; a merge-time notice is gone after a reload once shown; an empty guest cart shows no sign-in prompt; a body over 16 KiB is a `400`; the merge-notice kind names are not asserted.
- **Not covered in the browser** (unit and integration level in T2–T5): reload at the Asia/Dhaka midnight (E11), concurrent writers (C-1–C-3), log content (S-3), staff roles other than admin.
