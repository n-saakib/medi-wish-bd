# Ticket 07 E2E test plan

Support-assisted account recovery for Customers, branch `ticket-07-support-recovery` based on `d2840bb`. The specs were committed test-first in `b7164d2`, to fail until the feature landed (implementation plan §5: T4, T5, T6, T7, T8). Ticket 71 later merged them into `tests/browser/accountRecovery.spec.ts`; other cases are now backend or component tests. Commit, merge, push and deployment need separate authorization.

Sources: story `07-assisted-account.md`, its sub-tickets, `07-implementation-plan.md` (rewritten 2026-12-05), DECISIONS R1–R7 and `TESTING.md`. **Contract names, labels and behaviour come from the implementation plan:** §0 for routes, keys, error codes, enum values, table, audit types, element ids and every UI label, and §4 for behaviour. This page does not repeat them; on a conflict the plan wins.

## Accepted behavior

A Customer who cannot sign in contacts the store. Only an **Admin** (Super Admin included) may run a recovery check, from `/admin/users/<id>` on the **Account recovery** card.

- **Identity check (R7a, D4).** Outside the app: government photo ID against the profile name and date of birth, plus the caller states the registered mobile and one saved delivery address. The Admin records only the method and the outcome.
- **Step-up (R7b).** Every recovery command needs the Admin's own password on top of a current Admin session, with the existing current-password limit (5 wrong per hour per User, shared with Ticket 11 contact changes). No MFA, OTP or emailed code (Ticket 62).
- **Targets (R7c, D2, D3).** Only Customer-role accounts, `ACTIVE` or `CLOSURE_REQUESTED`, never the Admin's own. Eligibility is decided before the Admin password is checked: a refused target answers `409 RECOVERY_REFUSED` and counts no password attempt.
- **Outcomes.** "Couldn't confirm" records the check and changes nothing else. "Identity confirmed" records the check and shows the username and a single-use code once; it expires after 30 minutes and replaces any earlier live code. Five wrong codes void it. There is no per-username or per-hour completion limit.
- **Repeats.** A repeated `commandId` re-checks the Admin password and never issues or shows a code again.
- **Completion.** `/recover-access` (linked as **Forgot?** from `/sign-in`) takes username, code and new password; it replaces the password, consumes the code and revokes every session. A live code survives role changes, but completion requires the Customer role at that moment. Every failure, including a retry after a lost success response, is the same `400 RECOVERY_CODE_INVALID`.
- **Records.** One table, `account_recovery_checks`, is the record of checks and holds the code state. `security_audit_events` gets only `ACCOUNT_RECOVERY_CODE_FAILED` and `ACCOUNT_RECOVERY_COMPLETED` (plus the existing `CURRENT_PASSWORD_FAILED`).

## Test-side names

Only names the plan does not define:

| Kind | Name |
| --- | --- |
| Spec file | [`accountRecovery.spec.ts`](tests/browser/accountRecovery.spec.ts.md) |
| Helper | `tests/browser/accountRecoverySupport.ts`, unit-tested by `tests/accountHelpers.test.ts` |
| Tags | `@t07` and `@t07-T5`, `@t07-T6` or `@t07-T7`; `@smoke`, `@security`, `@a11y`, `@compat` and `@cross-NN-07` on some cases |
| Narrow width | 375 px (plan T7, the `matrix.spec.ts` widths) |

## Coverage by acceptance and task

| Case (`accountRecovery.spec.ts`) | Covers | Tags (plus `@t07`) | Projects |
| --- | --- | --- | --- |
| E2E-07-01 | Admin confirms identity, the Customer recovers, earlier sessions end, records (AC1–AC5, R7) | `@t07-T5`, `@smoke`, `@cross-03-07`, `@cross-11-07`, `@cross-12-07`, `@cross-13-07` | both |
| E2E-07-11 | Code shown once; secrets stay out of storage, URLs, console, audit rows and the log (AC3) | `@t07-T5`, `@t07-T6`, `@security` | both |
| E2E-07-08 | `/recover-access` errors, kept and cleared fields, submit without JavaScript | `@t07-T5` | both |
| E2E-07-03 | A demoted Admin, a target turned staff and a Moderator get no code | `@t07-T5`, `@t07-T6`, `@security`, `@cross-08-07` | Chrome |
| E2E-07-31 | Keyboard at phone (375 px) and wide (1280 px) width | `@t07-T7`, `@a11y`, `@compat` | both |

The other planned cases are proved lower: the API contract (E2E-07-20 to 27) and concurrency by backend tests (`AccountRecoveryIT`, `ConcurrentAccountRecoveryIT`), and page states by `tests/AccountRecoveryForm.test.tsx`, `tests/AccountRecoveryDialog.test.tsx` and `tests/AccountRecoveryCard.test.tsx`. The demonstration spec was removed.

## Fixtures and helpers

- **Harness.** The [test API](tests/browser/testApi.ts.md) global setup: per-run `mw_browser_<hex>` schema and role, API on `18115`, site on `3115`, 10-second access tokens, `test-api.log`. Check both ports are free, never stop another session's process, run one browser suite at a time.
- **Data.** Each test makes its own synthetic Users. A recovery target gets a full name and date of birth (`ProfileApi.save`) and one saved address (`AddressApi`). Customers come from `apiCustomer`, `registerThroughApi` or `syntheticCustomer`; staff from `apiStaff`, `grantRole`, `signedInAdmin`, `signedInModerator`. A test needing the Super Admin makes its own (`makeSuperAdmin` or `apiSuperAdmin`).
- **Reused helpers.**
  - Sessions: `ApiSession`, `expectRevoked`, `expectActive`, `changeRole` (`apiSession.ts`); `removeRole` (`testApi.ts`, keeps sessions active).
  - Errors: `expectError(response, status, code, message?)` from `profileSupport.ts`, which accepts any code, for non-recovery routes. On the recovery routes the specs call `expectRecoveryError` (below). `apiSession.ts`'s `expectError` is typed to its seven Ticket 08 codes and is not used for the new codes.
  - Database: `sessionStates`, `tableFingerprints`, `storedProfile`, `setAccountState`, `storedAddresses`.
  - Browser and privacy: `encodedForms`, `urlScanText`, `signIn`, `signInStaff`. `watchPage` is not used: it keeps only `status METHOD path` lines and console errors and checks them by exact equality, which cannot scan bodies or answer "no request to X" over a long journey.
- **`expectRevoked` timing.** It first asserts the session's token is younger than 9 s (`accessTokenLifetimeMs − 1000`), so the `401` proves revocation, not expiry. Refresh the session immediately before the revoking action and call `expectRevoked` straight after it. `expectActive` refreshes by itself.
- **`accountRecoverySupport.ts`**, not a spec:
  - Copy and contracts: the plan §0 labels and messages (the `/recover-access` network failure reuses the existing `errors.genericError` text); `codePattern`; `uuidPattern`; exact key lists `overviewKeys`, `historyKeys`. `looseCopy(text)` matches copy inside a longer text with either apostrophe; `anyTimeCopy(template)` matches a copy template at any time, for the dialog and history times the plan does not pin; `chipPattern` is the card chip at any time. The chip's exact time uses `formatDateTime` from `src/lib/dateTime.ts`, re-exported.
  - Fixtures: `recoveryTarget(request)` (the Data target: Customer, User id and saved address), `newPassword()` (inside the 6 to 30 rule), `otherCode(code)` (a well-formed code other than `code`).
  - Errors: `expectRecoveryError(response, status, code, message?)` asserts the status by a step-naming message first, so a failure on a recovery route never prints the body, then checks the bounded error as `profileSupport.ts`'s `expectError` does.
  - API wrappers returning the raw response: `recordCheck(admin, userId, { method, outcome, password, commandId? })`, `completeRecovery(request, { username, recoveryCode, newPassword })`.
  - SQL readers (each calls `checkedTarget` first): `recoveryCheckRows(username)`, returning outcome, actor, target, `request_id`, `completed_at` and `codeHashIsNull`; `liveCode(username)` → `{ expiresInMs, wrongCodes } | null`; `recoveryAuditRows(username)`; `passwordAttemptRow(username)`; `passwordFingerprint(username)`, a hash of the stored verifier that is never printed; `recordTablesText()`, both record tables as text for secret scans.
  - Page objects: `recoveryCard(page)` (the section around the card heading; the empty-history line is read from it, as the plan does not say whether it sits in the disclosure), `checkDialog(page)` (Start button, dialog, radios, password, Save, Saving, Cancel, Done, shown code, alerts), `recoverForm(page)` (the `/recover-access` fields, buttons and messages in `main`), `openRecoveryCard(page, userId)`, `openRecoveryHistory(page)` (opens the "Previous checks" disclosure), `historyOutcomes(history, outcome)`, `fillCheckDialog(page, { method, outcome, password })`, `submitCheck` and `shownCode`.
  - Field and dialog errors: `expectFieldError(field, text?)` checks `aria-invalid`, the accessible description and a linked message under the field (any message for a client check, whose text the plan does not pin); `expectDialogError(page, text)` checks a visible alert that no dialog input's `aria-describedby` names.
  - Network control: `holdNext(page, matches)` (holds the next matching request until released, or fails it as a network error when released with `fail`) and `loseFirstResponse(page, matches)` (`route.fetch()` sends the request to the server, a `401` is passed through so the session client can refresh and resend, and only the first non-`401` answer is aborted in the browser; it returns the server's answers so the test keeps a lost code). The unit test covers the `401` pass-through with a stub route.
  - Recorder, the only one the specs use: `recordPage(page)` subscribes to the page's `request`, `response`, `console` and `framenavigated` events and returns three growing arrays and `settled()`:
    - `calls`: one entry per `/api/` request (preflights left out) `{ method, path, query, status, requestId, requestBody?, text }`. `query` is the URL's search part, scanned with the other surfaces. `status` and `text` are the response's (error bodies included); a request with no response (aborted or pending) keeps `status: null`, and reading `text` throws until its body is read; `unanswered(label)` names a request left without an answer on purpose. `requestId` is the response's `X-Request-ID`. `requestBody` is set only for the check `POST` and holds only `{ commandId }`, never the password or another field.
    - `console` (every message, any level) and `urls` (main-frame URLs).
    - `settled()` awaits the pending `response.text()` reads, and at most two seconds the requests under way; assertions call it first, and reading the `text` of a body that was not read throws.
    - Expired tokens: access tokens live 10 s and the session client answers a `401` on an Admin route by refreshing and resending once (`src/lib/session.ts` `authenticatedFetch`), so a `401` entry may precede the real one. "The check `POST`", a route's request count and a status read from `calls` mean entries whose status is not `401` (as `recordProfileCalls`; `checkPosts(calls, userId?)` and `completionPosts(calls)` apply this one rule); "no request to X" counts every entry. The public completion route sends no token and is unaffected.
    - "The recovery routes" below means the Admin overview `GET`, the check `POST` and the completion `POST`. `storedText(page)` returns the page's `localStorage`, `sessionStorage` and cookie values as one string. The unit test drives `recordPage` with a stub page that emits those events, an unanswered request and a failing `text()` included, and covers the copy, fixture and call-filter helpers.
  - Privacy: the helpers never print a code, password, mobile, email or address; assertion messages name the step, not the value.

## Earlier stories

The plan's list, with the present spec names. Rerun at T6 and on the final T8 revision (`npm run test:browser`, both projects):

| Story | Suites | Joined by |
| --- | --- | --- |
| 03 sign-in, refresh and revoke | `journey.spec.ts`, `privacy.spec.ts`, `matrix.spec.ts` | E2E-07-01 |
| 08 staff roles | `staffRoles.spec.ts` | E2E-07-03 |
| 11 profile | `profile.spec.ts` | E2E-07-01 |
| 12 addresses | `addresses.spec.ts` | E2E-07-01 |
| 13 Admin profile | `adminProfiles.spec.ts` | E2E-07-01 |

Recovery does not touch the cart; Ticket 23's `cart.spec.ts` runs only as part of the cumulative suite.

## Outside this plan

Backend and unit coverage that the browser cannot prove (plan §5), listed so it is not duplicated: U1 rules (decision matrix, expiry boundary, fifth-wrong-code boundary, normalization); `StaffRoleMigrationIT`; `AccountRecoveryIT` (restart persistence and replay after restart); `AccountRecoveryRegressionIT`; `ConcurrentAccountRecoveryIT` (parallel completions, same-`commandId` commands, completion racing a role change, with barriers); overview query counts; frontend units for projections, one `commandId` per dialog opening and the form states.

## Commands

From the worktree's `frontend`, with the 55433 test cluster, after building `backend/target/medi-wish.jar`, and with ports `18115` and `3115` free:

```powershell
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npm run test:browser -- --grep "@t07"
npm run test:browser -- --grep "@t07-T5"
npm run test:browser -- --grep "@smoke"
npm run test:browser
npx vitest run --project unit tests/accountHelpers.test.ts
npx tsc --noEmit
npx eslint tests --max-warnings 0
```

A task's gate is its `@t07-T<n>` tag plus every earlier gate of this ticket. Until Ticket 07 closes, other tickets' cumulative runs add `--grep-invert "@t07"`. `npm run verify` and a browser run both build into `.next`; never run them at the same time.

## Verification

Record per task: revision, date, command, counts per file and browser, and any environment block, then the T8 cumulative run.

**T5 frontend gate, 2026-12-06**, on `81641cc` plus the uncommitted `tests/accountRecovery.integration.test.ts`; cluster 55433, API 18115, site 3115, jar built 03:52 that day.
- `npm run verify` passed: lint, typecheck, 71 unit files / 1,759 tests, build. It needs `TEST_DB_HOST`/`TEST_DB_PORT` set; without them 6 cases in the existing `tests/addressSupport.test.ts` fail on the database-target guard (not a Ticket 07 change).
- Under the test API harness, `npm run test:integration` passed 14 files / 24 tests (both new Ticket 07 cases) and `npm run probe` reported up/up.
- `npm run test:browser -- --grep "@t07"`: 23 passed, 1 skipped (opt-in demo E2E-07-40) per browser; 46 passed on Chrome and Edge in 4.4 min.
- `matrix.spec.ts` (5), `staffRoles.spec.ts` (24) and `adminProfiles.spec.ts` (12) per browser: 82 passed in 3.5 min.
- No feature, spec or helper change was needed.

**Full frontend run, 2026-12-06**, frontend at `84f3825` (unchanged at `350d3ab`, which touches only backend tests and docs); API jar built at `ffaf486`; cluster 55433; `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set.
- `npm run verify` passed: lint with 0 warnings, typecheck, 71 unit files / 1,773 tests, build.
- Under the test API harness, `npm run test:integration` passed 14 files / 24 tests and `npm run probe` reported up/up.
- `npm run test:browser` (whole suite, one worker, 1.1 h): 1,672 of 1,686 passed, 14 skipped, 0 failed. Chrome and Edge each had 836 passed and 7 skipped; the skips are the demos gated by `MEDI_WISH_DEMO_DIR`, including E2E-07-40. All 23 non-demo Ticket 07 cases passed on both browsers.

**In-app browser check, 2026-12-06**, at `0145768` with the API jar built at `ffaf486`, site on 3115 and API on 18115 (cluster 55433). Run by hand in the desktop app's browser with synthetic users; everything passed and no fix was needed.
- Admin: the card shows on a Customer; a wrong password gives a field error and clears the field; a confirmed check shows the username and code, focuses the heading, keeps Tab inside the dialog, closes on Escape, and leaves "Code issued" on the card. A "Couldn't confirm" check shows the no-code result and appears under Previous checks. Save stays disabled until the form is complete, and for a spaces-only password.
- Moderator, Admin, Super Admin and self targets show "Only customer accounts can be recovered here." with no start button. A Moderator opening the Admin page sees "Only Admins can manage users."
- The Super Admin records a check using only the keyboard; each radio group is one Tab stop. After a promotion to Moderator on the same page, a new check is refused with "This account can't be recovered here." and the reloaded card shows the non-Customer message.
- Customer: the sign-in "Forgot?" link opens `/recover-access`. A wrong code shows the uniform error and clears the code and password. A lowercase code with the right username changes the password and shows the success alert. The old password is then refused, the new one signs in, and the profile and address are unchanged. A code issued before a promotion is refused.
- `/recover-access` sends a signed-in user away (guest-only, as planned) and fits a 375 px viewport without horizontal scroll.

**Merged-branch narrow run, 2026-12-06**, at `16709fd` (Ticket 24 account cart merged into Ticket 07) plus one test-only fix; API jar built 06:52 that day; cluster 55433; `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set.
- `npx playwright test accountRecovery accountCartPages accountCartRegression accountCartSmoke accountCartApi matrix staffRoles.spec adminProfiles.spec profile.spec addresses.spec journey` on Chrome and Edge: 468 passed, 2 skipped (the demos gated by `MEDI_WISH_DEMO_DIR`), 2 failed in 34.4 min, 234 cases per browser, 1 skipped per browser. Both failures were flakes: E2E-24-09 "the 51st Product is refused" (Chrome) hit the 240 s timeout with a disposed request context and passed on rerun; E2E-07-07 (Edge, then Chrome on rerun) threw `Unexpected end of JSON input` because a reload or Back aborted the recorder's read of an overview `GET` body, leaving an empty text.
- Fix: E2E-07-07 now skips overview `GET`s whose recorded body is empty and still requires at least one readable overview. After it, E2E-07-07 passed 3 of 3 repeats per browser (6 passed, 1.1 min). No product or backend change.
- Under the test API harness, `npm run test:integration` passed 15 files / 26 tests and `npm run probe` reported up/up.
- T8 demo: `npx playwright test accountRecoveryDemo` with `MEDI_WISH_DEMO_DIR` set to `D:\Web Dev\medi-wish-bd\.scratch\launch-reconciliation	icket-drafts - Recover registered account access after losing verified contacts\evidence\demo-2026-12-06`: E2E-07-40 passed on Chrome and Edge (2 passed, 46 s). Each project's `steps.txt` has six PASS lines with fixed phrases only; no code, password, mobile number or email.
