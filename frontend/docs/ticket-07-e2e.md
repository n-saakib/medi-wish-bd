# Ticket 07 E2E test plan

Support-assisted account recovery for Customers, branch `ticket-07-support-recovery` based on `d2840bb`. The specs were committed test-first in `b7164d2` and fail until the feature lands; each first runs green in the task that owns it (implementation plan §5: T4, T5, T6, T7, T8). Commit, merge, push and deployment need separate authorization.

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
| Spec files | `accountRecoveryApi.spec.ts` (T4), `accountRecoveryPages.spec.ts` (T5), `accountRecoveryRegression.spec.ts` (T6), `accountRecoverySmoke.spec.ts` and `accountRecoveryA11y.spec.ts` (T7), `accountRecoveryDemo.spec.ts` (T8, opt-in) |
| Helper | `tests/browser/accountRecoverySupport.ts`, unit-tested by `tests/accountRecoverySupport.test.ts` |
| Tags | `@t07` and exactly one `@t07-T<n>` (the task whose completion first makes the test pass). Besides those only `@smoke` on E2E-07-30 and `@cross-NN-07` where a test joins an earlier story |
| Narrow width | 375 px (plan T7, the `matrix.spec.ts` widths) |

## Coverage by acceptance and task

| Contract | Scenarios |
| --- | --- |
| AC1/AC2: only an Admin with password step-up; nothing inferred from Q37 (R1) | E2E-07-10, 20, 22 |
| AC3: records without secrets; single-use restricted code; closure state kept | E2E-07-01, 04, 11, 24, 25, 27 |
| AC4: authorized API and completion screen; "Couldn't confirm" changes nothing; no OTP or email | E2E-07-01, 02, 08 |
| AC5: real browser and real API | E2E-07-01–04, 06–09, 30; demonstration E2E-07-40 |
| AC6: integration, contract, regression, sanity, non-functional | T4 to T7 sets below; earlier suites rerun at T8 |
| R7: D4 guidance, Admin password per command, Customer targets only | E2E-07-01, 06, 09, 22, 23 |

| Task | Scenarios | Count |
| --- | --- | --- |
| T4 API contract | E2E-07-20 to 27 | 8 |
| T5 integration and cross-story, plus the plan's T3 page-state specs (main agent, first green at T5) | E2E-07-01 to 04, 06 to 09 | 8 |
| T6 regression, security, concurrency | E2E-07-10, 11, 12, 14 | 4 |
| T7 smoke, accessibility, compatibility | E2E-07-30, 31, 32 | 3 |
| T8 demonstration | E2E-07-40 (opt-in) | 1 |

That is 24 tests per browser (23 in ordinary runs, because the demo is opt-in), 48 on Chrome and Edge. IDs 05, 13 and 15 are retired (folded into 01 and 08, or left to `ConcurrentAccountRecoveryIT`); IDs are not reused.

**Positive control.** Every test also checks something true only once the feature exists: the card heading, a `200` check response, the `/recover-access` form or a `204` completion. A `401`, `403`, `404` or a missing button alone never passes. Refusal tests pair each refused actor or target with an accepted one in the same test.

## Fixtures and helpers

- **Harness.** The [test API](tests/browser/testApi.ts.md) global setup: per-run `mw_browser_<hex>` schema and role, API on `18115`, site on `3115`, 10-second access tokens, `test-api.log`. Check both ports are free, never stop another session's process, run one browser suite at a time.
- **Data.** Each test makes its own synthetic Users. A recovery target gets a full name and date of birth (`ProfileApi.save`) and one saved address (`AddressApi`). Customers come from `apiCustomer`, `registerThroughApi` or `syntheticCustomer`; staff from `apiStaff`, `grantRole`, `signedInAdmin`, `signedInModerator`. A test needing the Super Admin makes its own (`makeSuperAdmin` or `apiSuperAdmin`).
- **Reused helpers.**
  - Sessions: `ApiSession`, `expectRevoked`, `expectActive`, `changeRole` (`apiSession.ts`); `removeRole` (`testApi.ts`, keeps sessions active).
  - Errors: `expectError(response, status, code, message?)` from `profileSupport.ts`, which accepts any code, for non-recovery routes. On the recovery routes the specs call `expectRecoveryError` (below). `apiSession.ts`'s `expectError` is typed to its seven Ticket 08 codes and is not used for the new codes.
  - Database: `sessionStates`, `tableFingerprints`, `storedProfile`, `setAccountState`, `storedAddresses`, `deleteUser`.
  - Browser and privacy: `encodedForms`, `urlScanText`, `signIn`, `signInStaff`. `watchPage` is not used: it keeps only `status METHOD path` lines and console errors and checks them by exact equality, which cannot scan bodies or answer "no request to X" over a long journey.
- **`expectRevoked` timing.** It first asserts the session's token is younger than 9 s (`accessTokenLifetimeMs − 1000`), so the `401` proves revocation, not expiry. Refresh the session immediately before the revoking action and call `expectRevoked` straight after it. `expectActive` refreshes by itself.
- **New `accountRecoverySupport.ts`**, not a spec:
  - Copy and contracts: the plan §0 labels and messages (the `/recover-access` network failure reuses the existing `errors.genericError` text); `codePattern`; `uuidPattern`; exact key lists `checkResultKeys`, `overviewKeys`, `historyKeys`. `looseCopy(text)` matches copy inside a longer text with either apostrophe; `anyTimeCopy(template)` matches a copy template at any time, for the dialog and history times the plan does not pin; `chipPattern` is the card chip at any time. The chip's exact time uses `formatDateTime` from `src/lib/dateTime.ts`, re-exported.
  - Fixtures: `recoveryTarget(request)` (the Data target: Customer, User id and saved address), `newPassword()` (inside the 6 to 30 rule), `otherCode(code)` (a well-formed code other than `code`).
  - Errors: `expectRecoveryError(response, status, code, message?)` asserts the status by a step-naming message first, so a failure on a recovery route never prints the body, then checks the bounded error as `profileSupport.ts`'s `expectError` does.
  - API wrappers returning the raw response: `recordCheck(admin, userId, { method, outcome, password, commandId? })`, `recoveryOverview(admin, userId)`, `completeRecovery(request, { username, recoveryCode, newPassword })`.
  - SQL readers (each calls `checkedTarget` first): `recoveryCheckRows(username)` and `recoveryCheckRowsById(checkIds)` (for a deleted User), returning outcome, actor, target, `request_id`, `completed_at` and `codeHashIsNull`; `liveCode(username)` → `{ expiresInMs, wrongCodes } | null`; `expireLiveCode(username)`, which moves both `occurred_at` (31 min back) and `code_expires_at` (1 min back) because `ck_account_recovery_checks_verified` requires `code_expires_at > occurred_at`; `recoveryAuditRows(username)`; `passwordAttemptRow(username)`; `passwordFingerprint(username)`, a hash of the stored verifier that is never printed; `recordTablesText()`, both record tables as text for secret scans.
  - Page objects: `recoveryCard(page)` (the section around the card heading; the empty-history line is read from it, as the plan does not say whether it sits in the disclosure), `checkDialog(page)` (Start button, dialog, radios, password, Save, Saving, Cancel, Done, shown code, alerts), `recoverForm(page)` (the `/recover-access` fields, buttons and messages in `main`), `openRecoveryCard(page, userId)`, `openRecoveryHistory(page)` (opens the "Previous checks" disclosure), `historyOutcomes(history, outcome)`, `fillCheckDialog(page, { method, outcome, password })`, `submitCheck` and `shownCode`.
  - Field and dialog errors: `expectFieldError(field, text?)` checks `aria-invalid`, the accessible description and a linked message under the field (any message for a client check, whose text the plan does not pin); `expectDialogError(page, text)` checks a visible alert that no dialog input's `aria-describedby` names.
  - Network control, copied from the existing spec-local helpers rather than new patterns: `holdNext(page, matches)` (as `staffRoles.spec.ts`; holds the next matching request until released, or fails it as a network error when released with `fail`) and `loseFirstResponse(page, matches)` (as `addresses.spec.ts`; `route.fetch()` sends the request to the server, a `401` is passed through so the session client can refresh and resend, and only the first non-`401` answer is aborted in the browser; it returns the server's answers so the test keeps a lost code). The unit test covers the `401` pass-through with a stub route.
  - Recorder, the only one the specs use: `recordPage(page)` subscribes to the page's `request`, `response`, `console` and `framenavigated` events and returns three growing arrays and `settled()`:
    - `calls`: one entry per `/api/` request (preflights left out) `{ method, path, query, status, requestId, requestBody?, text }`. `query` is the URL's search part, scanned with the other surfaces. `status` and `text` are the response's (error bodies included); a request with no response (aborted or pending) keeps `status: null` and empty `text`. `requestId` is the response's `X-Request-ID`. `requestBody` is set only for the check `POST` and holds only `{ commandId }`, never the password or another field.
    - `console` (every message, any level) and `urls` (main-frame URLs).
    - `settled()` awaits the pending `response.text()` reads; assertions call it first, and a read that fails because the page navigated leaves `text` empty.
    - Expired tokens: access tokens live 10 s and the session client answers a `401` on an Admin route by refreshing and resending once (`src/lib/session.ts` `authenticatedFetch`), so a `401` entry may precede the real one. "The check `POST`", a route's request count and a status read from `calls` mean entries whose status is not `401` (as `recordProfileCalls`; `checkPosts(calls, userId?)` and `completionPosts(calls)` apply this one rule, and `lastIssuedCode(calls, userId?)` reads the newest issued code without printing it); "no request to X" counts every entry. The public completion route sends no token and is unaffected.
    - "The recovery routes" below means the Admin overview `GET`, the check `POST` and the completion `POST`. `storedText(page)` returns the page's `localStorage`, `sessionStorage` and cookie values as one string. The unit test drives `recordPage` with a stub page that emits those events, an unanswered request and a failing `text()` included, and covers the copy, fixture and call-filter helpers.
  - Privacy: the helpers never print a code, password, mobile, email or address; assertion messages name the step, not the value.

## Scenarios

The steps are minimal. Each scenario adds its assertions to one flow instead of repeating the flow. UI text is the plan §0 label.

### T4: API contract (`accountRecoveryApi.spec.ts`)

#### E2E-07-20 Who may use the routes (R1 at the API)

- **Assert:**
  - Anonymous, an invalid Bearer token and a signed-out Admin token get `401 AUTHENTICATION_REQUIRED` on the Admin `GET` and `POST`.
  - A Customer, a DeliveryPerson and a Moderator get `403 ACCESS_DENIED` on both. The Moderator has first done an existing staff catalog read, so a Q37-style permission does not leak.
  - An Admin and the Super Admin get `200`.
  - The completion route accepts an anonymous call without a CSRF token and ignores an invalid Bearer token.
  - An Admin whose role is removed with `removeRole` between two calls gets `403 ACCESS_DENIED` on the next one.

#### E2E-07-21 Strict input and bounded errors

- **Given:** an Admin and Customer C, who holds a live code; the completion cases use C's username.
- **Assert:**
  - Admin `POST`: an unknown or missing key, a non-string value, a bad enum, an `otp` or `authenticatorCode` key, malformed JSON, a blank or 129-character `password`, and a 17 KiB body answer `400 INVALID_REQUEST`; a non-JSON body also answers `400 INVALID_REQUEST` (existing `/api/admin/users/` rule).
  - Completion: the same key, type and size cases, a blank or 51-character username, a malformed code (11 or 13 symbols, a `U`) and a 5- or 31-character password answer `400 INVALID_REQUEST`; a non-JSON body answers `415` with `INVALID_REQUEST`.
  - A path id that is not a UUID answers `400`; an unknown User answers `404 NOT_FOUND` on `GET` and `POST`.
  - Afterwards there is no new check row, `liveCode(C).wrongCodes` is unchanged and the Admin's `passwordAttemptRow` has not moved.

#### E2E-07-22 The Admin password step-up and its limit

- **Assert:**
  - A wrong password, with either outcome, answers `400 CURRENT_PASSWORD_INVALID` (existing envelope message), records no check and no code, counts once and writes one `CURRENT_PASSWORD_FAILED` audit row.
  - A correct password after some wrong ones succeeds and clears the Admin's attempt row.
  - After five wrong attempts the sixth, even with the correct password, answers `429 TOO_MANY_ATTEMPTS`. A second Admin is unaffected.
  - The counter is shared with Ticket 11: the locked-out Admin's own profile contact change answers `429`.
  - The target Customer's current-password row is unchanged.

#### E2E-07-23 Targets that can't be recovered are refused before the password is counted

- **Assert:**
  - The Admin's own account and DeliveryPerson, Moderator, Admin and Super Admin targets answer `409 RECOVERY_REFUSED` with the correct password and with a wrong one. A wrong password here leaves the Admin's attempt row unchanged and writes no `CURRENT_PASSWORD_FAILED` row.
  - No check row is created; the targets' role, sessions and `passwordFingerprint` are unchanged.
  - The `GET` `eligibility` is `SELF` or `NOT_CUSTOMER` respectively. An eligible Customer in the same test gets `200` (positive control).

#### E2E-07-24 Completion failures share one generic answer

- **Cases:**
  1. an unknown username;
  2. a known Customer without a code;
  3. a Moderator's username;
  4. a wrong code;
  5. an expired code (`expireLiveCode`; the `GET` then shows `pendingCodeExpiresAt: null`);
  6. a used code;
  7. a code replaced by a newer confirmed check;
  8. Customer A's code sent with Customer B's username while both hold live codes;
  9. A's right code sent with A's mobile, then A's email, as `username` (completion looks up by username only, D9).
- **Assert:**
  - Every case answers `400 RECOVERY_CODE_INVALID` with the same body apart from `requestId`, and changes no password or session.
  - Only cases 4, 7 and 8 raise the live code's `wrongCodes`, by one (the newer code's in case 7, B's in case 8); afterwards each live code still completes for its own account.
  - After case 7 the newer code works.

#### E2E-07-25 Five wrong codes void a code

- **Steps:**
  1. Customer X: four wrong codes, then the right code.
  2. Customer Y: five wrong codes, then the right code.
- **Assert:**
  - Step 1 completes.
  - In step 2 the right code answers `RECOVERY_CODE_INVALID` and Y's password is unchanged. Y's check row has `code_hash` NULL and no `completed_at`; there are exactly five `ACCOUNT_RECOVERY_CODE_FAILED` rows for Y.

#### E2E-07-26 Exact projections, history bound and read-only GET

- **Assert:**
  - The check result (`VERIFIED`, `NOT_VERIFIED`), the overview and each history row have exactly their key lists, with no contact, hash, wrong-code count or code. `NOT_VERIFIED` has `recoveryCode` and `codeExpiresAt` null; `VERIFIED` has `codeExpiresAt − recordedAt = 30 min`.
  - With 21 checks recorded the overview returns the newest 20, newest first.
  - Repeated `GET`s write no row (`tableFingerprints`).
  - `GET` and `POST` answers carry `Cache-Control: no-store`; the completion answers `204` with no body.

#### E2E-07-27 Repeating a command never issues or shows a second code

- **Assert:**
  - The same `commandId` with the same data and the correct password answers `200` with `replayed: true`, `recoveryCode: null`, `codeExpiresAt: null`. There is still one check row, and the original code still completes afterwards.
  - The same `commandId` with a wrong password answers `400 CURRENT_PASSWORD_INVALID` and is counted.
  - The same `commandId` with a different target, method or outcome, or sent by a different Admin, answers `409 ID_CONFLICT` and changes nothing.

### T5: integration, cross-story and page states (`accountRecoveryPages.spec.ts`)

#### E2E-07-01 An Admin confirms identity and the Customer recovers access in the browser

Tags `@t07 @t07-T5 @cross-03-07 @cross-11-07 @cross-12-07 @cross-13-07`. This is the I1 journey.

- **Given:** Admin A signed in in context 1, which uses `timezoneId: 'America/Los_Angeles'` (as E2E-11-38) so the Asia/Dhaka rendering is proven on any workstation; Customer C (name, date of birth, one address) with session S1 in context 2 and S2 as an `ApiSession`; Customer D signed in through the API (control); `recordPage` on every page.
- **Steps:**
  1. A opens `/admin/users/<C>`. The Profile and Addresses cards (Ticket 13) and the Account recovery card show; the history disclosure says "No recovery checks yet."
  2. **Start recovery check**: the dialog shows the D4 guidance. A chooses **Video call** and **Identity confirmed**, enters their own password and presses **Save check**.
  3. The issued view shows C's username and the code. A presses **Done**.
  4. In a fresh context 3, a visitor opens `/sign-in`, follows **Forgot?** to `/recover-access`, and enters C's username in upper case with a trailing space, the code in lower case with spaces, and a new password. Refresh S2, then press **Change password**.
  5. Straight after the success text: `expectRevoked(S2)`.
  6. In context 2, C reloads `/account`.
  7. In context 3, the visitor signs in with the old password, then with the new one.
  8. In context 1, A reloads the card and opens the history.
  9. In context 3, C changes the mobile on `/account/profile`, first confirming with the old password, then with the new one.
- **Assert, UI:**
  - The issued view shows a code matching `codePattern`, the username and an expiry 30 minutes after the check, equal to the POST's `codeExpiresAt` formatted in Asia/Dhaka (not in the browser's Los Angeles zone).
  - After **Done** the card shows the "Code issued · expires {time}" chip (same Asia/Dhaka time) and an "Identity confirmed" row with A, Video call and the time; the code text is in no element.
  - `/sign-in`, `/recover-access` and the dialog have no OTP, email-code, authenticator or "send code" control.
  - `/recover-access` shows the §0 success text and only the **Sign in** link; the form and every code and password value are gone from the DOM.
  - Context 2 lands on `/sign-in` with "Your session has expired. Please sign in again." (Ticket 03).
  - The old password shows the existing sign-in error; the new one reaches `/account`.
  - After step 8 the row shows "Code used {time}" and there is no chip.
  - In step 9 the old password shows the current-password error and changes nothing; the new one saves the change (Ticket 11, R3).
- **Assert, API:**
  - In `calls`, the check `POST` answers `200` with `replayed: false` and the completion `204`.
  - The new session refreshes and rotates (Ticket 03). D's session is still active (`expectActive`); A's is proven by step 8.
  - No entry of `calls` is a request to `/api/auth/password-reset/*`, `/api/auth/mfa/*`, `/api/user/me/email-verification*` or `/api/user/me/mobile-change*`.
- **Assert, DB (before step 9):**
  - `sessionStates(C)`: every earlier session is `account-recovery`; the new one is `active`. `passwordFingerprint(C)` changed.
  - `storedProfile(C)` and `storedAddresses(C)` equal their values before (mobile, email, name, date of birth, `accountState`, version).
  - The check row has outcome `VERIFIED`, A as actor, C as target, `request_id` equal to the check `POST`'s `requestId` in `calls`, `completed_at` set and `code_hash` NULL.
  - Exactly one `ACCOUNT_RECOVERY_COMPLETED` row (subject C) and no `ACCOUNT_RECOVERY_CODE_FAILED` row. (The secret scan of recovery and audit rows is E2E-07-11.)

#### E2E-07-02 "Couldn't confirm" records the check and changes nothing else

Tags `@t07 @t07-T5`.

- **Given:** Customer C signed in with two sessions; a live code issued to C earlier by Admin B through the API; Admin A signed in in the browser.
- **Steps:**
  1. Take `tableFingerprints` of every table except `account_recovery_checks`, `current_password_attempt_limits`, `admin_profile_access_events` and the two session tables.
  2. A records **In person** and **Couldn't confirm** with the correct password, then presses **Done** (the card reloads, plan §4.8) and opens "Previous checks".
- **Assert:**
  - Before **Done** the dialog shows "Check saved. No code was issued." and no code. After it, in the opened history, "Couldn't confirm" is above B's "Identity confirmed", and B's chip still shows.
  - The fingerprints, `security_audit_events` included, are unchanged. Both of C's sessions are `active`; the old password still signs in.
  - `liveCode(C)` is unchanged, and B's code still completes afterwards.
  - The new check row has outcome `NOT_VERIFIED`, `code_hash` NULL and A as actor.

#### E2E-07-03 Role changes from Ticket 08 take effect on recovery

Tags `@t07 @t07-T5 @cross-08-07`.

- **Given:** Super Admin S; Admins A and B; Customer C holding a live code from A; Customers D and D2; former Moderator M, demoted to Customer.
- **Steps:**
  1. S changes C to DELIVERY_PERSON through the API (`changeRole`).
  2. Complete recovery with C's code.
  3. A reloads C's card.
  4. S changes C back to CUSTOMER; complete recovery with the same code.
  5. B opens the check dialog for D. `removeRole(B, 'ADMIN')` (sessions stay). B presses **Save check**.
  6. A opens M's card and records a confirmed check.
  7. A opens the check dialog for D2 and fills it (confirmed, correct password). S changes D2 to DELIVERY_PERSON (`changeRole`). A presses **Save check**.
- **Assert:**
  - Step 2 answers `400 RECOVERY_CODE_INVALID`, C's password is unchanged and `liveCode(C).wrongCodes` is 0.
  - Step 3 shows "Only customer accounts can be recovered here." and no **Start recovery check**.
  - Step 4 answers `204`: a live code survives role changes, and only the role at completion counts.
  - Step 5: the `POST` answers `403 ACCESS_DENIED` (status from `calls`), the dialog shows "You no longer have access to this.", and no check row exists for D.
  - Step 6 shows **Start recovery check** and the check succeeds.
  - Step 7: the `POST` answers `409 RECOVERY_REFUSED`, the dialog shows "This account can't be recovered here." and no code, no check row exists for D2, and A's `passwordAttemptRow` is unchanged.

#### E2E-07-04 A closing account can be recovered and stays closing; a deleted account's checks are kept

Tags `@t07 @t07-T5 @cross-11-07 @cross-12-07`.

- **Given:** Customer C1 in `CLOSURE_REQUESTED` (`setAccountState`); Customer C2 holding a live code.
- **Steps:**
  1. The Admin card for C1 shows **Start recovery check** beside the Ticket 13 closing chip. The Admin records a confirmed check and C1 completes recovery.
  2. Note C2's `checkId`s, then `deleteUser(C2)`.
  3. The Admin opens `/admin/users/<C2>`.
- **Assert:**
  - C1 stays `CLOSURE_REQUESTED` and signs in with the new password; a profile edit still answers `409 ACCOUNT_CLOSING` (Ticket 11) and an address write is still refused (Ticket 12).
  - `recoveryCheckRowsById` finds C2's rows with a NULL target.
  - Step 3 shows the existing not-found state, so the card never mounts and `calls` holds no recovery request; through the API, `recoveryOverview(admin, <C2 id>)` answers `404 NOT_FOUND`.

#### E2E-07-06 A wrong Admin password is shown in the dialog; the lockout is announced

Tags `@t07 @t07-T5`.

- **Steps:**
  1. Submit the dialog with a wrong password.
  2. Retype the correct password and submit again.
  3. Press **Done**. Spend five wrong passwords through the API (`recordCheck`), then open a new dialog and submit the correct password.
- **Assert:**
  - Step 1 shows "Your password is wrong." under "Your password" with `role="alert"`; the field has `aria-invalid` and its `aria-describedby` points at that message (plan §4.8). The password field is empty; no code and no check row.
  - Step 2's check `POST` carries the same `requestBody.commandId` in `calls` as step 1's and shows the issued code.
  - Step 3 shows "Too many wrong passwords. Try again later." as a dialog-level `role="alert"` message linked to no field, no code, and no new check row.

#### E2E-07-07 The code is shown once and never again

Tags `@t07 @t07-T5`.

- **Steps:**
  1. Issue a code.
  2. Press **Done**.
  3. Issue a second code, then press Escape on the issued view.
  4. Reopen the dialog and cancel it.
  5. Reload the page.
  6. Go to `/admin/users`, then press the browser's Back.
  7. Issue a third code, then reload while the issued view is open.
- **Assert:**
  - After steps 2 to 7 no issued code's text is in any element, hidden ones included, and in `calls` each code appears only in the `text` of its own issuing `POST`. No `GET` overview carries a code or hash in any key.
  - Escape acts as **Done**: after step 3 the card has reloaded, with the chip at the second code's expiry and its "Identity confirmed" row in the history. Step 4's dialog opens on an empty form.
  - After step 7 only the chip shows.

#### E2E-07-08 `/recover-access` validates, explains failures and recovers

Tags `@t07 @t07-T5`.

- **Given:** Customers C and C2, each holding a live code issued through the API.
- **Steps:**
  1. A signed-in Customer opens `/recover-access`.
  2. Signed out, once the page's session check (`/api/auth/refresh`) has answered so the form is hydrated: submit the form empty, then with a malformed code (11 symbols, or a `U`), and with a 5-character password.
  3. Submit a well-formed wrong code.
  4. Fill the right code and a new password, and make that request fail at the network (`page.route` abort).
  5. Retype only the new password (plan §4.8 clearing rule: the username and code stay after a network failure) and submit.
  6. In a separate `javaScriptEnabled: false` context (as `withServerPage` in `storefrontPages.spec.ts`), open `/recover-access`, fill the three fields with C2's username, C2's live code and a new password, and submit natively.
- **Assert:**
  - Step 1 is sent away as `/sign-in` sends a signed-in Customer (`useSessionRedirect('guest')`).
  - Step 2 shows field errors and sends no request (the form is `noValidate`, plan §4.8). The New password field has no `maxlength`: a 31-character value is cleared, the field stays focused and shows "That password is longer than 30 characters, so it was cleared. Enter 6 to 30 characters." (owner decision 2026-12-06, so a pasted password is never cut silently; the API case is E2E-07-21).
  - Step 3 shows "That code is wrong or has expired. Ask support for a new code."; the code field is empty and focused, the password field is empty, and `liveCode(...).wrongCodes` is 1.
  - Step 4 shows the generic retry message; the username and code fields keep their values, the password field is empty, and the credentials are unchanged.
  - Step 5 shows the success text, no form, no field value left in the DOM and no OTP, email-code or authenticator control; the new password signs in.
  - Step 6: the submit is a main-frame `POST` navigation and adds to `urls`; the page's URL, the submit's URL and the context's `urls` contain none of the three values in any `encodedForms` encoding (`urlScanText`), and C2's `passwordFingerprint` and `liveCode` are unchanged. Step 5's hydrated success in the same test is the positive control.

#### E2E-07-09 Targets that can't be recovered are explained without an action

Tags `@t07 @t07-T5`.

- **Given:** an Admin viewing their own account, a DeliveryPerson, a Moderator, another Admin and the Super Admin.
- **Steps:** Open each target's page, then the eligible Customer's page with the first recovery `GET` failed at the network (`holdNext(..., fail)`); press **Retry**.
- **Assert:** The own account shows "You can't recover your own account."; each staff account shows "Only customer accounts can be recovered here."; none shows **Start recovery check**, and `calls` holds no check `POST`. For the eligible Customer the failed load shows "Recovery details couldn't load." with **Retry** while the Profile and Role cards still show; after **Retry** the card shows the button (positive control).

### T6: regression, security and concurrency (`accountRecoveryRegression.spec.ts`)

#### E2E-07-10 R1: Moderators get no recovery in the browser

Tags `@t07 @t07-T6`.

- **Assert:** A signed-in Moderator, after using the staff catalog, sees the existing denial on `/admin/users/<id>`, no Account recovery card, and `calls` holds no request to a recovery route. An Admin in the same test sees the card (positive control). (Customers and DeliveryPersons are E2E-13-06, unchanged.)

#### E2E-07-11 Secrets stay out of logs, records, storage, URLs and responses

Tags `@t07 @t07-T6`.

- **Steps:** Note the `test-api.log` byte offset and start `recordPage` on both pages, then run a full journey in the browser:
  1. A wrong Admin password in the dialog.
  2. A retypes the password and saves a confirmed check, which shows the code; **Done**.
  3. Through the API, replay that check (`recordCheck` with the check `POST`'s `requestBody.commandId` from `calls` and A's password); keep the response text. (The browser replay is E2E-07-14.)
  4. On `/recover-access`, a wrong code, then completion with the code.
  5. Read `storedText` on both pages and `await settled()`.
- **Assert:**
  - Secrets: neither code form (display and normalized) nor the new, old or Admin password, in any `encodedForms` encoding, appears in the log bytes after the offset, in any text of `account_recovery_checks` or `security_audit_events`, in `storedText`, in `urls` and the recorded API request URLs with their query (`urlScanText`), in `console`, in the step 3 replay text, or in the `text` of any entry of `calls` (error bodies included) except the code in its own issuing `200`.
  - Contacts: C's mobile, email and address, in any `encodedForms` encoding, appear nowhere in the log bytes after the offset, the recovery and audit rows, `storedText`, `urls`, `console` or the step 3 replay text, nor in the `text` of `calls` entries for the recovery routes. Other routes are not scanned for contacts: the Ticket 13 profile `GET` on the same page carries them by design.
  - The step 3 replay answers `200` with `replayed: true` and `recoveryCode: null`.
  - C's username appears in no new log line and no recovery or audit row text. Response bodies may carry it (plan S-04).
  - Positive controls: the log slice, both record tables, `storedText` (holds `MW_REFRESH`) and `urls` are not empty, the audit rows hold the expected types, and `calls` holds the wrong-code `400`s and the `204` completion, so each scan reads real data.

#### E2E-07-12 A double submit makes one check and one completion

Tags `@t07 @t07-T6`.

- **Steps:** Hold the check `POST` (`holdNext`, as E2E-08-40), double-click **Save check** and press Enter; release. Then hold the completion `POST`, double-click **Change password** and press Enter; release.
- **Assert:** While each request is held its button is disabled and reads "Saving…" or "Changing…". `calls` holds exactly one check `POST` and one completion `POST`, the latter `204`. One check row, one password change and one `ACCOUNT_RECOVERY_COMPLETED` row.

#### E2E-07-14 A lost response is retried safely

Tags `@t07 @t07-T6`.

- **Steps:**
  1. Admin side: `loseFirstResponse` lets the check `POST` reach the server (keeping its code for the test only) and aborts the browser's copy. The Admin retypes the password and presses **Save check** again in the same dialog, closes the replay view with **Done**, then starts a new check.
  2. Customer side: the completion is lost the same way (`loseFirstResponse`); the Customer retypes only the new password (plan §4.8: after a network failure the username and code stay), presses **Change password** again, then signs in with the new password.
- **Assert:**
  - Step 1 shows "We couldn't save the check. Try again." The retry resends the same `requestBody.commandId` (`calls`) and shows "This check was already saved. Its code can't be shown again. Start a new check if the customer still needs one." with no code; there is one check row. The new check has a new `requestBody.commandId` and code; the first code answers `RECOVERY_CODE_INVALID` and the new one works.
  - In step 2, after the lost response the username and code fields keep their values and the password field is empty; the retry shows "That code is wrong or has expired. Ask support for a new code." (the uniform answer), and the new password signs in.

### T7: smoke, accessibility and compatibility

#### E2E-07-30 Smoke: the shortest journey and one refusal

Tags `@t07 @t07-T7 @smoke`, in `accountRecoverySmoke.spec.ts`.

- **Steps:** API-seeded Admin and Customer; a confirmed check in the browser; completion at `/recover-access`; sign-in with the new password.
- **Assert:** A malformed code shows a field error and sends no request. A Customer token on the Admin `POST` answers `403`. Runs on Chrome and Edge as the compatibility gate.

#### E2E-07-31 Keyboard, names, focus and announced errors

Tags `@t07 @t07-T7`, in `accountRecoveryA11y.spec.ts`.

- **Steps:** Reach **Start recovery check** with Tab. In the dialog the radios move with the arrow keys and Enter submits; focus is trapped; Escape and **Cancel** close it and **Done** returns focus to the button. Complete `/recover-access` by keyboard alone.
- **Assert:** Every control has an accessible name and the fieldsets have legends ("How did you check?", "Result"). Errors follow plan §4.8, as in E2E-07-06: a field error (the dialog's wrong password; `/recover-access` client checks and the wrong-code message) sits under its field, which gets `aria-invalid` and an `aria-describedby` pointing at it; dialog-level errors are `role="alert"` with no field link. Targets are at least 44 px and the focus ring is amber. Outcome text is shown, not colour alone.

#### E2E-07-32 Phone and desktop widths

Tags `@t07 @t07-T7`, in `accountRecoveryA11y.spec.ts`.

- **Steps:** At 375 px and 1280 px, view the card, the dialog (form and issued view) and `/recover-access`.
- **Assert:** No horizontal scroll; the code shows whole on one line at 375 px.

### T8: demonstration

#### E2E-07-40 The demo script, end to end

Tags `@t07 @t07-T8`, in `accountRecoveryDemo.spec.ts`. Skipped unless `MEDI_WISH_DEMO_DIR` is set, as in `adminProfilesDemo.spec.ts`. It runs the six demo steps of plan §1 in two browsers and writes step evidence (revision, step, observed result, no secrets) to that folder. The manual in-app-browser check at T8 follows the same plan §1 steps; record the revision, the date and each observed result. Screenshots are supplementary only.

## Earlier stories

Rerun at T6 and on the final T8 revision (`npm run test:browser`, both projects). Suites the scenarios join:

| Story | Suites | Joined by |
| --- | --- | --- |
| 03 sign-in, refresh and revoke | `journey.spec.ts`, `privacy.spec.ts`, `matrix.spec.ts` | E2E-07-01 |
| 08 staff roles | `staffRoles.spec.ts`, `staffRolesApi.spec.ts` | E2E-07-03, 20 |
| 11 profile | `profile.spec.ts`, `profileApi.spec.ts` (E2E-11-25 removed routes) | E2E-07-01, 04, 22 |
| 12 addresses | `addresses*.spec.ts` | E2E-07-01, 04 |
| 13 Admin profile | `adminProfiles.spec.ts`, `adminProfilesApi.spec.ts` (E2E-13-11 key sets) | E2E-07-01, 04 |

Recovery does not touch the cart; Ticket 23's `cart*.spec.ts` runs only as part of the cumulative suite. Ticket 24 (account cart) is not on `dev`; if it merges first, plan X-24 adds the account-cart check.

Existing tests expected to change in place when the feature lands, each recorded in that spec's mirror page:

- the `/sign-in` keyboard order in `matrix.spec.ts` (the new **Forgot?** link);
- the detail-page keyboard and width tests E2E-08-47/48 and E2E-13-09 (the new card and button).

## Outside this plan

Backend and unit coverage that the browser cannot prove (plan §5), listed so it is not duplicated: U1 rules (decision matrix, expiry boundary, fifth-wrong-code boundary, normalization); `AccountRecoveryMigrationIT`; `AccountRecoveryIT` (restart persistence and replay after restart); `AccountRecoveryRegressionIT`; `ConcurrentAccountRecoveryIT` (parallel completions, same-`commandId` commands, completion racing a role change, with barriers); overview query counts; frontend units for projections, one `commandId` per dialog opening and the form states.

## Commands

From the worktree's `frontend`, with the 55433 test cluster, after building `backend/target/medi-wish.jar`, and with ports `18115` and `3115` free:

```powershell
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npm run test:browser -- --grep "@t07"
npm run test:browser -- --grep "@t07-T4"
npm run test:browser -- --grep "@smoke"
npm run test:browser
npx vitest run --project unit tests/accountRecoverySupport.test.ts
npx tsc --noEmit
npx eslint tests --max-warnings 0
```

A task's gate is its `@t07-T<n>` tag plus every earlier gate of this ticket. Until Ticket 07 closes, other tickets' cumulative runs add `--grep-invert "@t07"`. `npm run verify` and a browser run both build into `.next`; never run them at the same time. The demonstration runs with `$env:MEDI_WISH_DEMO_DIR` set to an absolute folder outside the repository.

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
