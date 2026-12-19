# Ticket 47 E2E and higher-level tests

Complete account closure and retain only required transaction evidence. Worktree `worktrees\ticket-47-closure-finish`.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `47-e2e-test-plan.md`; the behavior contract (completion rules, routes, copy, UI) by `47-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/47 - Complete Account Closure and retain only required transaction evidence/`). This page records what the frontend tests cover, how the sweep is opted into and what has been run.

## Cases and specs

| Case | Spec | Proves |
| --- | --- | --- |
| API-47-01 to API-47-03 | [`accountClosureCompletionApi.spec.ts`](tests/browser/accountClosureCompletionApi.spec.ts.md) | the immediate `CLOSED` answer and the unchanged waiting answers, revoked credentials (token, refresh, sign-in by username, mobile and email), a waiting account completed by the sweep (Chrome only) |
| E2E-47-01 to E2E-47-05 | [`accountClosureCompletionPages.spec.ts`](tests/browser/accountClosureCompletionPages.spec.ts.md) | close with nothing open; waiting then completed by staff work; old tab sent to sign-in; staff still see the retained Orders and reports; guest credentials, tracking and re-registration independent of the closed account |
| E2E-47-10 to E2E-47-13 | [`accountClosureCompletionRegression.spec.ts`](tests/browser/accountClosureCompletionRegression.spec.ts.md) | a failed message and an uncollected Order resolved; late correction recreates nothing; double press, lost answer and recovery on a closed account; no private data in traces, logs, URLs or storage |
| E2E-47-20 | [`accountClosureCompletionSmoke.spec.ts`](tests/browser/accountClosureCompletionSmoke.spec.ts.md) | smoke (Sanity) |
| E2E-47-21 | [`accountClosureCompletionA11y.spec.ts`](tests/browser/accountClosureCompletionA11y.spec.ts.md) | keyboard, announcements, 44 px targets, 375 and 1280 px |
| E2E-47-30 | [`accountClosureCompletionDemo.spec.ts`](tests/browser/accountClosureCompletionDemo.spec.ts.md) | demonstration; skipped without `MEDI_WISH_DEMO_DIR` and the sweep variable |
| N-47-01 | [`accountClosureCompletion.integration.test.ts`](tests/accountClosureCompletion.integration.test.ts.md) | both halves of the Node failure path |
| U-F1 to U-F4 | [`accountClosure.test.ts`](tests/accountClosure.test.ts.md), [`AccountClosure.test.tsx`](tests/AccountClosure.test.tsx.md), [`SessionProvider.test.ts`](tests/SessionProvider.test.ts.md), [`sessionRedirect.test.ts`](tests/sessionRedirect.test.ts.md), [`SignOutNotice.test.tsx`](tests/SignOutNotice.test.tsx.md) | `CLOSED` projection, the `deletion` bullet, ending the session with the `accountClosed` notice, its redirect and message |

Helpers: [`accountClosureSupport.ts`](tests/browser/accountClosureSupport.ts.md) (id-keyed readers, `retainedEvidence`, fixtures, sweep control account), unit-checked by [`accountClosureSupport.test.ts`](tests/accountClosureSupport.test.ts.md); the harness change is in [`testApi.ts`](tests/browser/testApi.ts.md) and [`testApi.test.ts`](tests/testApi.test.ts.md). Every spec is tagged `@t47` and a task tag (`@t47-T5` to `@t47-T8`).

## Sweep opt-in

The jar starts with the closure sweep off. Tests that need the worker (`@t47-sweep`: API-47-03, E2E-47-02, 03, 10a, 30) run in their own invocation: `MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S npx playwright test --grep @t47-sweep` (the config then limits the run to that tag); every other test runs with `--grep-invert "@t47-sweep"`. A negative "still waiting" check needs a control account K2 closed by SQL after the trigger and polled to `CLOSED`; no test sleeps for a fixed time.

## Assumptions and deviations

- Ticket 46 tests that closed an account with nothing open (E2E-46-04, API-46-02, E2E-46-12, E2E-46-13) now give K one Placed Order so the closure still waits; the closed outcome belongs to E2E-47-xx.
- `closureCopyKeys` gained the `home` and `signIn` namespaces and `errors.authenticationFailed`; `closure.readOnly` is replaced by `closure.deletion`, taking `{count}`.
- `historyFixture(ctx, { kinds, guest })` takes options so single-Order cases build only what they need.
- After completion every reader is keyed by User id (a UUID, validated before any SQL); `removedData` reports presence and counts, never values.
- Page-test details resolved while writing (see each spec page): E2E-47-01 uses a two-line cart, the "profile tab" of E2E-47-03 is `/account`, the stale cancel of E2E-47-03 is clicked manually because the answer is `401`, and the Admin checks of E2E-47-12(c) expect `404 NOT_FOUND` (`UserNotFoundException`, the code every existing Admin 404 uses and the one the Admin page's not-found state reads).
- The closed notice on `/` is assumed to be a focused `role="status"` region; if production renders it as an alert the Smoke and A11y locators change.

## Implementation state

Test-first: the production code for Ticket 47 (backend completion, the `CLOSED` view, `closure.deletion`, `home.accountClosed`, the `accountClosed` sign-out notice) did not exist when these tests were written, so the production-dependent units are red by design.

## Verification

On 2026-12-19, base `8709145c` plus the uncommitted Ticket 47 test changes: `npx vitest run --project unit tests/testApi.test.ts` 123 passed; `tests/accountClosureSupport.test.ts` 40 passed and 2 red until `messages/en.json` has `closure.deletion` and `home.accountClosed`; `tests/accountClosure.test.ts`, `tests/AccountClosure.test.tsx`, `tests/SessionProvider.test.ts`, `tests/sessionRedirect.test.ts` and `tests/SignOutNotice.test.tsx` fail only on the Ticket 47 expectations; `tests/addresses.test.ts` and `tests/profile.test.ts` pass. `npx tsc --noEmit -p .` reports only the ten missing-production errors (`signOut({ notice })` and the `accountClosed` notice type).

**Not run:** every Playwright spec and N-47-01 (they cannot pass before the production code exists), `npm run verify`.
