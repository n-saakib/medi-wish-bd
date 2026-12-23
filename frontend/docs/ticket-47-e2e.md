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
| N-47-01 | [`session.integration.test.ts`](tests/session.integration.test.ts.md), [`refusals.integration.test.ts`](tests/refusals.integration.test.ts.md) | both halves of the Node failure path |
| U-F1 to U-F4 | [`accountClosure.test.ts`](tests/accountClosure.test.ts.md), [`AccountClosure.test.tsx`](tests/AccountClosure.test.tsx.md), [`SessionProvider.test.ts`](tests/SessionProvider.test.ts.md), [`sessionRedirect.test.ts`](tests/sessionRedirect.test.ts.md), [`AccountSummary.test.ts`](tests/AccountSummary.test.ts.md) | `CLOSED` projection, the `deletion` bullet, ending the session with the `accountClosed` notice, its redirect and message |

Helpers: [`accountClosureSupport.ts`](tests/browser/accountClosureSupport.ts.md) (id-keyed readers, `retainedEvidence`, fixtures, sweep control account), unit-checked by [`accountHelpers.test.ts`](tests/accountHelpers.test.ts.md); the harness change is in [`testApi.ts`](tests/browser/testApi.ts.md) and [`testApi.test.ts`](tests/testApi.test.ts.md). Every spec is tagged `@t47` and a task tag (`@t47-T5` to `@t47-T8`).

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

The feature is built (backend completion and sweep, the `CLOSED` view, `closure.deletion`, `home.accountClosed`, the `accountClosed` sign-out notice). The specs written test-first now run green against it (see Verification).

## Verification

Results of 2026-12-19 at revision `1ff29e5a` (focused runs; cluster `127.0.0.1:55433`).

| Check | Result |
|---|---|
| Playwright Chrome `@t47`, non-sweep (`--grep-invert "@t47-sweep"`) | 11 passed |
| Playwright Chrome `@t47-sweep` (`MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S`) | 4 passed, 1 skipped (E2E-47-30 demo) |
| Playwright Chrome `@t46` | 16 passed, 1 skipped |
| Affected suites (Chrome) | 388 passed, 4 skipped |
| Playwright Edge `@t47` / sweep | 9 passed, 2 skipped / 3 passed, 2 skipped |
| Frontend unit `npx vitest run --project unit` | 140 files, 4252 passed |
| N-47-01 | 2 passed |
| Backend unit | 2275 passed |
| Backend ITs | green after 6 test fixes (commit `1ff29e5a`) |

**Built-in browser walk-through** (packaged jar with `APP_CLOSURE_SWEEP_ENABLED=true`, interval `PT3S`; site and API on ports shifted by 47 (3162/18162); synthetic Customers, a Moderator, a DeliveryPerson and an Admin):

- Customer with one open COD Order: `/account/closure` showed the new third bullet ("When they finish, we delete your profile, addresses and cart."); with the right password the page showed "Closing when 1 open item finishes." and **View them**. After staff delivered the Order and recorded the collection, the sweep completed the account within seconds (`CLOSED`, username `closed:<id>`); reloading `/account/closure` went to `/sign-in` with "Your session has expired.", and signing in with the old credentials showed the generic "Those details don't match an account."
- Customer with nothing open: the form showed the "straight away" bullets; pressing **Close my account** with the keyboard (Tab to the button, Enter) signed out at once to `/` and focus landed on the `role="status"` notice "Your account is closed. We deleted your profile, addresses and cart." At 375 px: no horizontal overflow, the button is 44 px high and the field 46 px.
- Staff: the retained Order is in the Moderator's **All** list and opens in the detail view (Delivered, COD collected, items, totals, delivery person) with no Customer username or profile field; the Admin's `/admin/users/<closed id>` shows "This user could not be found." (`GET /api/admin/users/<id>` answered `404`).
- Network and logs: no password, token or mobile in any URL; the API log (210 lines) has no walk-through username, mobile or email and no `closure.sweep.failed` line. Console errors were only the expected `401`s (the closed Customer's old session; B's first closure `POST` after the 10-second access token expired, then refresh and `200`) and the Admin `404`.
- No defect found.

**Not run:** the T8-only story-close suites, E2E-47-30 (demo; needs `MEDI_WISH_DEMO_DIR`), and the full cumulative suites (focused suites only, per the owner's loop rule).
