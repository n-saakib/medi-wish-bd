# Ticket 46 E2E and higher-level tests

Request account closure while finishing existing transactions. Worktree `worktrees\ticket-46-closure-request`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `46-e2e-test-plan.md`; the behavior contract (routes, payloads, error order, copy, UI) by `46-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/46 - Request Account Closure while finishing existing transactions/`, git-ignored). This page records what the files implement, the assumptions made where the plans are silent and the verification state. No results are recorded yet.

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-46-01 to API-46-03 | [`accountClosureApi.spec.ts`](tests/browser/accountClosureApi.spec.ts.md) | exact view and error envelopes, denied paths, the single-cause `400`/`409`/`415` matrix, restricted changes with R1 unchanged (Chrome only) |
| E2E-46-01 to E2E-46-06 | [`accountClosurePages.spec.ts`](tests/browser/accountClosurePages.spec.ts.md) | request and closing state on every account page; cancel and refunds keep working; stale tab and old session; invalid input; who sees what; guest independence |
| E2E-46-10 to E2E-46-13 | [`accountClosureRegression.spec.ts`](tests/browser/accountClosureRegression.spec.ts.md) | guest cart merge and old placement refused; recovery keeps closure; double press, lost answer, stale form and failed read; no private value in URLs, titles, storage, console or log |
| E2E-46-20 | [`accountClosureSmoke.spec.ts`](tests/browser/accountClosureSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-46-21 | [`accountClosureA11y.spec.ts`](tests/browser/accountClosureA11y.spec.ts.md) | keyboard, labels, announcements, 44 px targets, 375/1280 px |
| E2E-46-30 | [`accountClosureDemo.spec.ts`](tests/browser/accountClosureDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| N-46-01 | [`accountClosure.integration.test.ts`](tests/accountClosure.integration.test.ts.md) | both halves of the Node failure path |

Helpers: [`accountClosureSupport.ts`](tests/browser/accountClosureSupport.ts.md), unit-checked by [`accountClosureSupport.test.ts`](tests/accountClosureSupport.test.ts.md). Every spec is tagged `@t46` and a task tag (`@t46-T5` to `@t46-T8`); cross-story tags follow plan section 10. Production unit tests (U-F) belong to the implementation and are not written here.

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

## Expected red before the feature lands

- Every browser spec fails at its first positive control: `/account` has no **Close account** link and `/account/closure` does not exist.
- N-46-01 half 1 fails until `GET /api/user/me/closure` answers `401`; half 2 fails at the closure request.
- `accountClosureSupport.test.ts`: "finds every messages/en.json key" fails with the missing Ticket 46 keys (`account.closeAccount` and `closure.*`) until they exist. All other cases in that file pass.

## Commands

From `frontend/`: `npx tsc --noEmit -p .`, `npx eslint tests`, `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433 npx vitest run --project unit tests/accountClosureSupport.test.ts`, `npx playwright test --list --grep @t46`. Browser specs run against ports 18115/3115 through the shared harness; the demo needs `MEDI_WISH_DEMO_DIR` set to an absolute path outside the repository. Never run `npm run verify` and Playwright together.

## Verification

Written test-first on 2026-12-16 (worktree on `69e4aebe` plus uncommitted changes).

| Check | Result |
|---|---|
| `npx tsc --noEmit -p .` | clean |
| `npx eslint tests` | clean |
| `npx vitest run --project unit tests/accountClosureSupport.test.ts` | 11 passed, 1 failed as expected (the missing Ticket 46 copy keys) |
| Playwright and N-46-01 | not run: the closure routes and pages do not exist yet (environment, not a test failure) |
