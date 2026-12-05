# Ticket 24 E2E development contract

Account cart and merge of a guest cart at sign-in, branch `ticket-24-account-cart` based on `d2840bb`. The browser tests were written first (T1) on 2026-12-05; the feature (T2–T5) is not implemented yet, so the specs are red. Commit, merge, push and deployment are separate.

## Accepted behavior

A signed-in Customer's cart is stored with the account (`/api/user/me/cart`) and is the same on every device. At sign-in, registration or a restored session a guest cart in the tab is merged once into the account cart (`POST …/merges` with the stored `mergeId`): quantities add up and stop at 99, the cart fills to 50 lines and the rest are listed, Products no longer sold are not merged, and a repeated merge with the same id changes nothing. The guest key is then removed; after sign-out the tab holds an empty guest cart and the account cart stays. Each edit is an absolute, repeatable line command sent one at a time. A closing account can read its cart and cannot change it. A guest sees **Sign in to save your cart** on `/cart`. Checkout and delivery are later tickets.

## Coverage by acceptance and task

| Contract | Executable targets |
| --- | --- |
| Account cart persists across reloads, tabs and devices | E2E-24-01, 24-02, R-4, smoke |
| Guest cart merges at sign-in, registration and session restore; guest key removed | E2E-24-03, 24-04, E4, R-4 |
| Merge rules: add and cap at 99, fill to 50 and list the rest, unavailable not merged, notices | E2E-24-05 (two tests), 24-06 |
| Merge is idempotent; a lost answer is replayed; a failed merge keeps the guest lines | E2E-24-07, 24-09 merge and replay, R-3 |
| Failure, **Try again** and loading states | E2E-24-07 (five tests), a11y alerts and busy **Add** |
| Closing account is read only | E2E-24-08 (two tests), 24-09 `ACCOUNT_CLOSING`, a11y `aria-disabled` |
| API contract: 401, 400/415, 404, `CART_FULL`, body limit, ownership, methods | E2E-24-09 (ten tests) |
| Seen prices and price-change notices follow the account | E2E-24-02, 24-09, R-1 |
| No cart in web storage while signed in; nothing leaks between Customers or after sign-out | R-2 (two tests), R-4, S-2 |
| One command at a time, absolute quantities, reload when the tab becomes visible | E13, Rec-4 |
| Keyboard, narrow screens, one live region, blocked storage | `accountCartA11y.spec.ts` (eight tests) |
| Earlier stories still hold | `journey.spec.ts` (cart read counted apart), E2E-23-01 (storage `v: 2` with `mergeId`), R-4 of Ticket 23 rewritten |

Files: [`accountCartPages.spec.ts`](tests/browser/accountCartPages.spec.ts.md), [`accountCartOutage.spec.ts`](tests/browser/accountCartOutage.spec.ts.md), [`accountCartApi.spec.ts`](tests/browser/accountCartApi.spec.ts.md), [`accountCartRegression.spec.ts`](tests/browser/accountCartRegression.spec.ts.md), [`accountCartSmoke.spec.ts`](tests/browser/accountCartSmoke.spec.ts.md), [`accountCartA11y.spec.ts`](tests/browser/accountCartA11y.spec.ts.md); helpers [`cartSupport.ts`](tests/browser/cartSupport.ts.md) and their units [`cartSupport.test.ts`](tests/cartSupport.test.ts.md). 42 tests per browser (84 with Chrome and Edge), tagged `@t24` plus a task tag and one of `@t24-ui`, `@t24-api`, `@regression`, `@smoke`, `@a11y`.

Every test has a positive control that holds only once the feature exists (a `200` account-cart answer, a merge request, storage `v: 2`), so a refusal alone cannot pass.

## Commands

```powershell
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t24"
npx playwright test journey.spec.ts cartPages.spec.ts cartRegression.spec.ts
npx vitest run --project unit tests/cartSupport.test.ts
npx tsc --noEmit
npx eslint tests --max-warnings 0
```

The browser run needs `backend/target/medi-wish.jar` and the test cluster; see [`testApi.ts`](tests/browser/testApi.ts.md).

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

## Open points

- **Closing state is not visible before a refused write.** Neither the session nor the cart response carries the account state, so a closing account that signs in without a guest cart cannot show the closing alert or disabled controls on first opening `/cart`, as plan 4.8 describes. The tests cover the two provable cases (a refused merge at sign-in, a refused command mid-visit). Recommended: add the account state to the cart response; then add the direct case.
- **Pinned where the plan is silent:** two visibility changes cause two reads (Rec-4); the header count is 0 and cards show no stepper while the account cart is loading or its read failed; a merge-time notice is gone after a reload once shown; an empty guest cart shows no sign-in prompt; a body over 16 KiB is a `400`; the merge-notice kind names are not asserted.
- **Not covered in the browser** (unit and integration level in T2–T5): reload at the Asia/Dhaka midnight (E11), concurrent writers (C-1–C-3), log content (S-3), staff roles other than admin.
