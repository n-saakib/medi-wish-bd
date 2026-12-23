# Ticket 46 E2E and higher-level tests

Request account closure while finishing existing transactions. Worktree `worktrees\ticket-46-closure-request`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `46-e2e-test-plan.md`; the behavior contract (routes, payloads, error order, copy, UI) by `46-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/46 - Request Account Closure while finishing existing transactions/`, git-ignored). This page records what the files implement, the assumptions made where the plans are silent and the verification results (implemented feature, 2026-12-19).

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-46-01 to API-46-03 | [`accountClosureApi.spec.ts`](tests/browser/accountClosureApi.spec.ts.md) | exact view and error envelopes, denied paths, the single-cause `400`/`409`/`415` matrix, restricted changes with R1 unchanged (Chrome only) |
| E2E-46-01 to E2E-46-06 | [`accountClosurePages.spec.ts`](tests/browser/accountClosurePages.spec.ts.md) | request and closing state on every account page; cancel and refunds keep working; stale tab and old session; invalid input; who sees what; guest independence |
| E2E-46-10 to E2E-46-13 | [`accountClosureRegression.spec.ts`](tests/browser/accountClosureRegression.spec.ts.md) | guest cart merge and old placement refused; recovery keeps closure; double press, lost answer, stale form and failed read; no private value in URLs, titles, storage, console or log |
| E2E-46-20 | [`accountClosureSmoke.spec.ts`](tests/browser/accountClosureSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-46-21 | [`accountClosureA11y.spec.ts`](tests/browser/accountClosureA11y.spec.ts.md) | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-46-30 | [`accountClosureDemo.spec.ts`](tests/browser/accountClosureDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-46-01 | [`session.integration.test.ts`](tests/session.integration.test.ts.md), [`refusals.integration.test.ts`](tests/refusals.integration.test.ts.md) | both halves of the Node failure path |

Helpers: [`accountClosureSupport.ts`](tests/browser/accountClosureSupport.ts.md), unit-checked by [`accountHelpers.test.ts`](tests/accountHelpers.test.ts.md). Every spec is tagged `@t46` and a task tag (`@t46-T5` to `@t46-T8`); cross-story tags follow plan section 10. Production unit tests (U-F) belong to the implementation and are not written here.

## Assumptions and deviations

- `closingFixture` takes a context object (`api`, `actors`, `playwright`) instead of the plan's `closingFixture(api)`, because it seeds Products as an Admin, a Moderator and a DeliveryPerson, and places a signed-out guest Order.
- `expectError` in `apiSession.ts` does not list `ACCOUNT_CLOSING` or `CURRENT_PASSWORD_INVALID`, so `accountClosureSupport.ts` has `expectClosureError`; the `CURRENT_PASSWORD_INVALID` text is only checked to be non-empty, the `ACCOUNT_CLOSING` text is fixed.
- Copy arguments the plan does not pin: only `closure.openWork` and `closure.requested` take `{count}`; every other Ticket 46 key is plain text.
- DOM assumed: the **Close account** link is a link in `main` of `/account` with class `btn btn-ghost`; the closing warning is a polite `role="status"` region that the page focuses; every field error (required, wrong password, `429` and any other submit failure, including a lost answer: `errors.genericError`, B-UI2) is `aria-invalid` with the Password field's accessible description and the typed password is kept; only the load failure (with **Try again**) and the non-Customer access denial are `role="alert"`; **Try again** is a button; **View them** is a link to `/account/orders` shown only when the open count is above zero.
- `requestedAt` is not rendered, so microsecond comparisons go through the E2 read and `closureState`.
- Restricted-change cases use the session client's default token renewal, so each refusal has one cause (`409`), not an expired-token `401`.
- Fresh Users only: a database CHECK forbids setting a really-closed account back to Active by SQL.
- E2E-46-12(b) follows B-UI2: after the lost answer the form stays, the field shows `errors.genericError`, the password is kept and the button is enabled, so the Customer can press again, and (d) assumes the first read of `/account/closure` is the only closure `GET` before **Try again**.
- Single worker: the fingerprints include global table counts, so cases assume no other test writes those tables meanwhile.

## Implementation state

The feature is built: `/account` has the **Close account** link, `/account/closure` shows the closure form and the closing warning, and the profile, address book, cart and checkout are read-only for a closing account (`409 ACCOUNT_CLOSING` surfaces as a message). The specs above ran green against it (see Verification); the former test-first red state no longer applies.

## Commands

From `frontend/`: `npx tsc --noEmit -p .`, `npx eslint tests`, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit tests/accountHelpers.test.ts`, `npx playwright test --list --grep @t46`. Browser specs run against ports 18115/3115 through the shared harness; the demo needs `MEDI_WISH_DEMO_DIR` set to an absolute path outside the repository. Never run `npm run verify` and Playwright together.

## Verification

Results of 2026-12-19 at revision `1b4f6c41` (`e20ff05d` changed only a test). Cluster `127.0.0.1:55433`, ports 18115/3115.

| Check | Result |
|---|---|
| Backend unit `mvnw -o test` | 2200 passed |
| Backend focused ITs (e2e plan section 14 command) | failsafe summary 209 completed, 0 failures or errors (36 classes) |
| Frontend unit `npx vitest run --project unit` | 138 files, 4146 passed |
| Playwright chrome, grep `@t46\|@t11\|@t12\|@t24\|@t25\|@t33\|@t07\|@t13\|@t35\|@t36\|@t38\|@t43\|@t30\|@t44\|@smoke` | 458 passed, 11 skipped, 1 failed: E2E-46-10 was a test bug (`expectedTotal` 45.00 against the real 64.00 cart total); fixed in `e20ff05d`, then 4/4 on chrome |
| Playwright msedge, same grep | 444 passed, 26 skipped, 0 failed |
| E2E-46-10 on msedge after the fix | 1 passed |
| staffRoles and privacy specs | 120 passed |
| N-46-01 | 2 passed |
| E2E-46-30 demo | not run: needs `MEDI_WISH_DEMO_DIR` (environment, not a failure) |

Manual built-in-browser walk-through (synthetic Customer with one open COD Order and one cart line; synthetic Moderator), chrome-class browser at 1024 px and 375 px:

- `/account` shows **Close account**; `/account/closure` lists the no-new-orders, open-work ("1 open order or refund") and read-only-profile points. The open-work count's **View them** link and the closing date are not on the form: **View them** appears with the requested state (`closure.viewOpen`), and `requestedAt` is not rendered (assumption above).
- An empty password shows "Enter your password." and sends no `POST`; a wrong password shows "That password isn't correct."; the right one shows "Closing when 1 open item finishes." with **View them**.
- Afterwards `/checkout` says the account is closing and **Place order** is disabled; `/cart` and the category page say "Your account is closing, so your cart can't be changed." (Add refused with that message); the profile shows "Your account is closing." with **Save changes** disabled; `/account/orders` still lists the Order.
- A Moderator has no **Close account** link and `/account/closure` shows "You don't have permission to do that."
- At 375 px there is no horizontal overflow and the **View them** link is 44 px high. Console errors were only an expected `403` (Moderator on the closure read) and a `401` from the check's own cross-origin script request.
- No defect found. Not checked in the walk-through: the Orders detail page of a closing account and the rendering of the cart note on the closure form itself (the cart note shows on `/cart` and product listings).

**Post-merge sanity on `dev` `49df1453`, 2026-12-19** (default ports 18115/3115): jar rebuilt (SHA-256 `BE1A56F5E31FEDE20A35DF4D7AC1A087661186758C3850AC4F7851E2AEBABB43`); `npx playwright test --project=chrome --project=msedge --grep E2E-46-20 --workers=1` 2 passed (Chrome, Edge); N-46-01 2 passed (both halves); `npm run probe` `{"liveness":"up","readiness":"up"}`.

**Not run:** E2E-46-30 (demo); the full IT suite and the full cumulative browser suite (focused suites only, per the owner's loop rule).
