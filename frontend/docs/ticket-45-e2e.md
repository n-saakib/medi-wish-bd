# Ticket 45 E2E test plan

Staff regenerates one guest Order's password after manual verification, branch `ticket-45-guest-password-regeneration` cut from `dev` at `844a2e1` (Tickets 25, 26, 30, 33, 34 and 44 merged). **Status: plan written 2026-12-08; specs not yet written, nothing run.**

Sources: story `45-guest-support-reset.md` (AC1–AC7, U1, I1, R1, the required-test table, the credential-display regression paragraph, cumulative checkpoint), sub-tickets 45.T1–T8, `TESTING.md`, `WORKFLOW.md`, `DECISIONS.md` Q36 and Q37, ADR-0030, design `staff-guest-orders.html`.

## Contract source

The implementation plan `45-implementation-plan.md` (ticket-drafts folder; decisions D1–D14, integration cases C1–C11) is the contract; on any conflict the implementation plan wins (plan header) and this page is updated.

| Item | Contract (plan section) |
| --- | --- |
| Page | The **Guest password** section on `/staff/orders/{id}` of a guest Order: **Regenerate password** → dialog → once-only panel with **Copy** and **Done** (D9, D10, D12; §7 deviations: no list column, one form then the result, no cause named in the stale warning, "Retry after success" is the generic replay message) |
| API | `POST /api/staff/orders/{orderId}/guest-password`, `hasRole("MODERATOR")`, Bearer, no CSRF (D1) |
| Body | Exactly `commandId`, `credentialVersion`, `methods` (1–4 of `PRODUCTS`, `ADDRESS`, `CALLBACK`, `OTHER`), `outcome` (`VERIFIED` or `NOT_VERIFIED`), `note` (1–500) (D2) |
| Answer | `{commandId, outcome, recordedAt, credentialVersion, password, replayed}`; `password` only in the fresh `VERIFIED` answer, else `null`; `no-store` (D8) |
| Order of checks | Lock → account or unknown Order `404` → recorded command replays (`replayed: true`, no password, nothing written) or `409 ID_CONFLICT` → stale version `409 STALE_UPDATE` → write (D3, D4) |
| Revocation | Old password fails (verifier replaced); Ticket 30 `MW_GUEST_ORDER` cookies fail on their next read (version mismatch) (D6) |
| Detail | `guestAccess` is `null` for an account Order, else exactly `{credentialVersion}`; audit rows, notes and methods are never echoed (D9) |
| Client | Command id from `crypto.randomUUID()` when the dialog opens, kept on an uncertain failure; `409` closes, reloads and warns; replay shows the "can't be shown again" message; validation inline with no request (D11, D13) |
| Secret | Only in React state of the open dialog; never URL, storage, title, console (D12) |
| Out of scope | OTP "Forgot password?" (Ticket 31, on hold), SMS or email delivery, staff MFA (Ticket 63), list-row, bulk or per-mobile reset (D10, R1), account-password reset (Ticket 07) |

## Environment and ports

As for [Ticket 34](ticket-34-e2e.md#environment-and-ports): cluster 55433, test API 18115 and site 3115 started by `testApi.ts`, `$env:MEDI_WISH_TEST_PORT_SHIFT` for the run only when a port is busy, never stop another worktree's process, never run `npm run verify` alongside Playwright. Rebuild the fat jar with `mvnw -o -q -DskipTests package` after any IT run with `-Dspring-boot.repackage.skip=true`.

## Test data and isolation

- All data is synthetic. Guest Orders come from `placeGuestOrderThroughApi` (returns the real guest password and Tracking Number), account Orders from `placeAccountOrderThroughApi` (`checkoutSupport.ts`), each on a **fresh unique mobile** (`syntheticMobile()`). Staff get their role through `grantRole` and sign in with `signInFor`.
- **One Order per case.** Regeneration changes the target's verifier and version, so no case reuses another case's Order. Siblings that must stay untouched are placed under the same mobile as the target.
- Passwords, Tracking Numbers and mobiles are never printed. Failures compare booleans (`expect(text.includes(password), 'the page shows the password').toBe(false)`), as in `guestTrackingRegression.spec.ts`; the "shown" password is read only from the secret panel and compared, never attached or logged. Demo `steps.txt` has fixed phrases only.
- The stale case needs a version bump between load and submit: `bumpCredentialVersion(trackingNumber)` (`guestTrackingSupport.ts`, SQL through `psql`) after the dialog is open. `rotateGuestCredential` stays the Ticket 30 stand-in and is not used here.

## Fixtures and helpers

New `tests/browser/guestPasswordSupport.ts`, with a unit test `tests/guestPasswordSupport.test.ts`:
- `guestPasswordRoutes` (staff page, API path for an Order id);
- `regenerateBody(version, overrides)` (valid body with a fresh UUID, `methods ['PRODUCTS']`, a fixed synthetic note) and `regenerateGuestPassword(session, orderId, body)` over `ApiSession`;
- `expectRegenerated(body, {outcome, replayed, version})`: exact keys, `password` shape (`guestPasswordPattern`) only when fresh and verified, ISO `recordedAt`, returns the password for in-test use;
- `guestPasswordCopy` (section and dialog headings, labels, Shown once, replay, stale, validation messages, from `messages/en.json`);
- `guestPasswordUi(page)`: section, **Regenerate password**, dialog fields, **Record verification**, secret panel, **Copy**, **Done**;
- `regenerateInPage(page, {outcome, note})`: fills the dialog and returns the command response, with the password going only to the test's in-memory variable;
- `regenerationAudit(trackingNumber)`: `psql` read of `guest_password_regenerations` returning booleans and counts only (never the note); the version is read with `credentialVersion` from `guestTrackingSupport.ts`;
- `userCredentialFingerprint(mobile)`: `psql` per-row fingerprint (hash computed in SQL, one value returned) of the account Customer's `users` row and credential columns, for E2E-45-12.

Failure messages and `expect` labels never interpolate a password, note, mobile or Tracking Number.

Reuse: `guestTrackingSupport.ts` (`trackOrder`, `expectTracked`, `expectRefusedTrack`, `accessCookie`, `credentialVersion`, `bumpCredentialVersion`, `browserStoreText` which also reads IndexedDB names, Cache Storage keys, `history.state` and the URL, `trackingUi`), `staffOrdersSupport.ts` (`openStaffDetail`, `staffDetailUi`, `staffOrdersApi`, `expectStaffJson`, `expectStaffError`, `signInFor`, `staffDetailResponseWhere`, `orderVersion`, `orderEventCounts`, `acceptedSnapshot`), `guestOrdersSupport.ts` (`seedGuestOrdersProduct`, `placeGuestOrder`, `placeAccountOrder`, `staffDetailVersion`), `checkoutSupport.ts` (`orderIdOf`, `storedOrders`, `orderRowFingerprint`, `secretForms`, `tablesContaining`, `stubClipboard`, `guestPasswordPattern`, `syntheticRecipient`), `accountRecoverySupport.ts` (`holdNext`, `loseFirstResponse`, `recordPage`, `storedText`), `testApi.ts` (`grantRole`, `removeRole`, `psql`, `apiLogPath`), `catalogSupport.ts` (`actors`).

## Tags

`@t45` on every case, plus `@t45-T5`, `@t45-T6`, `@t45-T7` or `@t45-T8` by task. Cross-story cases carry `@cross-NN-45` explicitly. Extra tags follow the Ticket 44 convention: E2E-45-10 `@regression @security`, E2E-45-11 `@security`, E2E-45-12 `@regression @security`, E2E-45-20 `@smoke`, E2E-45-21 `@a11y @compat`.

## Spec files

| File | Cases |
| --- | --- |
| `guestPasswordApi.spec.ts` | E2E-45-03, 05, API halves of 11, 13, 14 |
| `guestPasswordPages.spec.ts` | E2E-45-01, 02, 04 |
| `guestPasswordRegression.spec.ts` | E2E-45-10, 11, 12, 13, 14, 15 |
| `guestPasswordSmoke.spec.ts` | E2E-45-20 (Chrome and Edge) |
| `guestPasswordA11y.spec.ts` | E2E-45-21 |
| `guestPasswordDemo.spec.ts` | E2E-45-30 |

## Browser and API cases

### T5: integration and contract

#### E2E-45-01 Admin and Moderator regenerate; the new password works on `/track`, the old one fails (D1, D4, D6, C1)
Two guest Orders, G1 for the Moderator and G2 for the Admin, each placed with its password P0. Browser per actor: sign in, open the detail (**Guest password** section is shown), **Regenerate password**, tick **Products** and **Address**, note, outcome **Verified**, **Record verification**. The secret panel shows a password P1 matching `guestPasswordPattern` and differing from P0. The command answer passes `expectRegenerated` (version 2, `replayed` false). The panel stays until **Done**; from the recorded requests there is no `GET /api/staff/orders/{id}` between the command answer and the **Done** click and exactly one after it (D12 reload rule); the reloaded detail has `guestAccess.credentialVersion` 2. The Order's own `outbox_events` and `notification_deliveries` rows (scoped by `order_id`) are unchanged around the regeneration (no SMS or email, see Not applicable). Then in a fresh guest context `/track`: P0 is refused (`expectRefusedTrack`, same refusal as a wrong password), P1 opens the Order (`expectTracked`). Order status, `version`, lines, totals and a sibling guest Order under the same mobile (verifier, version) are unchanged (`orderRowFingerprint`, `credentialVersion`). The audit row has actor, methods, outcome and version 1→2, and no password or `$argon2id` text in it. Tag `@cross-30-45`, `@cross-34-45`. Layer: browser + API + DB.

#### E2E-45-02 A tracking session opened before is revoked (D6, AC2)
Guest context opens G3 with P0 on `/track` (cookie `MW_GUEST_ORDER`, `accessCookie`). Staff regenerate G3 in the staff context. The guest context's next read (reload of `/track/order`) is refused and shows the access notice (`expectAccessNotice`); a `GET current` with the old cookie answers `401`. Opening with P1 gives a new session that works. Tag `@cross-30-45`. Layer: browser.

#### E2E-45-03 API contract and projection (D2, D8, D9, AC3)
As Admin over the real API on fresh Orders: a `VERIFIED` answer has exactly the six keys, `password` in the display form, `credentialVersion` +1, `Cache-Control: no-store` on this success and on the replay (error answers are covered by the shared error helper in their own cases), and the staff detail afterwards has `guestAccess` exactly `{credentialVersion}` (no note, methods or password key). A `NOT_VERIFIED` replay answers `expected_version`. `NOT_VERIFIED` answers `password: null`, version unchanged, and the old password still opens the Order. `methods` come back sorted in the audit (`regenerationAudit`). No answer text, and no table other than the verifier column, contains the password in any case form (`secretForms`, `tablesContaining` with a positive control on Tracking Number). Layer: API + DB.

#### E2E-45-04 Not verified records only (AC1, D4)
In the browser, choose **Not verified · record only**: no secret panel; the notice "Verification recorded. The password wasn't changed." is shown in the dialog with **Done**, and the detail reloads only after Done. By API and SQL: the audit row exists, the version is unchanged and the old password P0 still opens the Order on `/track`. Tag `@cross-30-45`. Layer: browser + API.

#### E2E-45-05 Replay after a lost response returns no password (D3, D11, AC4, AC5, C3)
API: send command K at version 1 (fresh answer, P1), send the same body again: `200`, `replayed: true`, `password` null, the original `recordedAt` and version 2, one audit row, P1 still opens the Order. K reused for another Order, or with another outcome, is `409 ID_CONFLICT`; K reused by the other staff role is `409 ID_CONFLICT`. A new command at version 2 is a second regeneration (new password, P1 stops working). Browser: `loseFirstResponse` drops the first command's answer; the dialog shows "We couldn't confirm the result. Try again." and stays open; **Record verification** again resends the same `commandId` (recorded request bodies) and shows the replay message without a password; the audit has one row and a new deliberate regeneration issues a new password. Layer: API + browser.

### T6: regression, security and recovery

#### E2E-45-10 Once-only display (D12, credential-display regression)
After the fresh answer: the password is visible once in the panel (selectable, `translate="no"`) and `Copy` writes exactly it to the stubbed clipboard (`stubClipboard`) and shows a "Copied" status. Not in the URL, document title, `localStorage`, `sessionStorage`, cookies, IndexedDB names, Cache Storage keys or `history.state` (`browserStoreText`), nor in console messages (listener registered before navigation); checked while the panel is open and after. Then for each exit — **Done**, Escape, reload and Back — the page text no longer contains the password (booleans) and the Guest password section shows no password text after **Done** or reload. The request URL and the staff detail answer never contain it. Negative check on the staff detail JSON: `guestAccess` has exactly the keys `{credentialVersion}`, with no history, note, methods or password anywhere under it. Layer: browser.

#### E2E-45-11 Wrong actors, anonymous and revoked session (D1, C11)
API on a fresh Order with a valid body: anonymous `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer`, Customer and DeliveryPerson `403 ACCESS_DENIED` (an oversized body from these gets 401/403, not `400`), non-JSON `415`; other methods on the route copy `StaffOrderSecurityTest.otherMethodsAndPathShapesStayDenied` (Ticket 34): with a Bearer token, `GET` and `HEAD` answer `401` (deny-by-default) and `PUT`, `DELETE` and a `POST` with a trailing slash answer `403` (CSRF), anonymous `GET` is `401`; encoded-slash and traversal shapes answer `400`. Nothing changes: version, verifier fingerprint and audit count equal the baseline. Browser: Customer and DeliveryPerson opening the detail see no Guest password section and no staff page. A Moderator demoted by an Admin after loading the detail: **Record verification** gets `401`, the page goes to `/sign-in` and shows the expired-session status, as the existing step 3 of `staffOrdersRegression.spec.ts` asserts (`toHaveURL(/\/sign-in(?:\?|$)/)` and the `role=status` text `expiredStatus`), the revoked session's old token answers `401`, a fresh sign-in as the demoted user answers `403`. Tag `@cross-08-45`. Layer: API + browser.

#### E2E-45-12 R1: no reset of registered accounts, no bulk or mobile reset (C10)
An account Order's id: the API answers `404 NOT_FOUND` (same body as an unknown or malformed id), its detail shows no **Guest password** section and `guestAccess` is `null`, and the account Customer's password still signs in. A Moderator calling the Ticket 07 account-recovery routes gets `403`. A guest Order and an account Order share a mobile: regenerating the guest Order leaves the account Order, its Customer's password and a sibling guest Order under the same mobile untouched (`userCredentialFingerprint` for the Customer's row, `orderRowFingerprint` and `credentialVersion` for the sibling Orders; `tableFingerprints` is not used because it is not deterministic on the shared cluster). The guest-orders list (Ticket 44) rows and the staff queue offer no regenerate control, and no route accepts a mobile or several Orders (a body with `mobile` or `orderIds` is `400`). The API log slice after the case holds neither this case's passwords nor its note text (positive control: a known later log line at the new offset). Tags `@cross-44-45`, `@cross-33-45`. Layer: API + browser.

#### E2E-45-13 Stale credential version (D3, D11, AC4, C5)
Browser: open the dialog at version 1, then `bumpCredentialVersion` through SQL, fill and **Record verification**. Answer `409 STALE_UPDATE`: the dialog closes, the detail reloads (new version, no new audit row) and the warning "The password changed meanwhile. Review the order before regenerating." shows; no password appears anywhere; a deliberate second attempt at the new version succeeds. API: stale body `409`, nothing written. The parallel races stay in backend IT C4. Tag `@cross-30-45` (credential version boundary). Layer: browser + API + DB.

#### E2E-45-14 Invalid and oversized input (D2, D13)
API: unknown or missing key, `commandId` not a UUID, `credentialVersion` `0`, `-1`, `1.5`, `"1"`, `2147483648`, `methods` empty, five entries, duplicate, unknown, non-array, `outcome` lower-case or unknown, `note` blank, 501 characters, a control character (`\n` accepted), non-object and `null` body, malformed `orderId` (`404`): each `400 INVALID_REQUEST` (or `404`), bounded, no echoed value, nothing written. A body over the limit with a staff token: bounded `400`. Browser: submitting with no method, a blank note or no outcome shows an inline error tied by `aria-describedby`, focus on the first invalid field and sends no request (request listener); a 501-character note is refused client-side; Escape and **Cancel** close without a request. Layer: API + browser.

#### E2E-45-15 Failure states keep the dialog honest (D11)
Aborted command (`route.abort`) and a `500` show the retry message with the dialog and the same command id kept (recorded bodies); a `400` shows the generic invalid-request message; while a command is held (`holdNext`), **Cancel** and the submit button are disabled, a double click sends one request and Escape leaves the dialog open; after release the password is shown. Page reload during the held request then **Regenerate** again uses a new command id; `holdNext` holds the request in the browser, so the first command never reached the server (assert audit count 0 and version 1 before the second command). Layer: browser.

### T7: sanity, accessibility and layout

#### E2E-45-20 Smoke (sanity)
One guest Order. A Moderator signs in, opens its detail, regenerates with **Verified**, sees the password once, **Done**; `/track` with the new password opens the Order; an anonymous API command answers `401` and a blank-note API command answers `400`. Runs on both projects (Chrome and Edge). Layer: browser + API.

#### E2E-45-21 Keyboard, labels and layouts
Keyboard only: tab to **Regenerate password**, the dialog traps focus (first field focused on open, Shift+Tab and Tab wrap), checkboxes and radios have visible labels and a grouped legend, **Record verification** by keyboard, focus moves to the secret panel's heading, Escape closes and focus returns to **Regenerate password**. Errors are linked by `aria-describedby`; the Shown once panel and the copy result are announced (`role="status"`). At 375 px the dialog fits with no page-level horizontal scroll and 44 px targets; at 1280 px it is one view. Layer: browser.

#### E2E-45-30 UAT demo
Tag `@t45-T8`; follows `guestOrdersDemo.spec.ts` (`test.setTimeout(600_000)`, `MEDI_WISH_DEMO_DIR` outside the repository, `steps.txt` per browser project with the revision and fixed-phrase PASS lines, never a Tracking Number, mobile, password or note): Moderator finds a guest Order through the Ticket 44 list, opens it, records a Not verified check, then a Verified regeneration, shows the once-only password, the guest tracks with it and the old one fails, then the replay message and the refused Customer. Layer: browser + API.

## Node integration test

N-45-01 the staffGuestPassword Node test (now `tests/guestOrders.integration.test.ts`) (vitest `integration` project, under `startTestApi`) checks `regenerateGuestPassword` and the `guestAccess` projection of `src/lib/staffOrders.ts` against the real API: a verified success projects the password, a replay projects `null`, and a stale or invalid command maps to the bounded error keys.

## Owned by unit and backend IT

The strict body parsing matrix, replay-before-stale ordering, `toString` secrecy, CHECK constraints and the migration from `044` (a Liquibase and catalog check), the parallel races at row-lock level (the same-version and same-command races, no E2E duplicate) and the log-line checks of plan C4, C8 and C9 are in `GuestPasswordRequestsTest`, `GuestPasswordServiceTest`, `GuestPasswordSecurityTest` and `GuestPasswordRegenerationIT`/`GuestPasswordRegressionIT` (plan §6), plus the client unit tests (`staffOrders.test.ts`, `GuestPasswordSection.test.tsx`); E2E-45-05, 13 and 14 exercise the same rules end to end and do not replace them.

## Cross-story cumulative cases

| Tag | Stories | Shared contract | Case |
| --- | --- | --- | --- |
| `@cross-30-45` | 30 guest tracking | New password opens `/track`, old fails, old cookie revoked, version boundary | E2E-45-01, 02, 04, 13 |
| `@cross-34-45` | 34 staff Orders | Detail page, status and `version` unchanged by regeneration | E2E-45-01 |
| `@cross-44-45` | 44 guest lookup | List links to the detail; list has no reset control | E2E-45-12, 30 |
| `@cross-33-45` | 33 account history | Account Order untouched, `404` | E2E-45-12 |
| `@cross-08-45` | 08 staff roles | Demotion revokes the command | E2E-45-11 |
| `@cross-25-45` | 25 checkout | Placement password has the same shape and verifier | E2E-45-01 |

## Existing specs affected

- **Edit:** `tests/browser/staffOrdersSupport.ts`: `staffDetailKeys` gains `guestAccess`, and `expectStaffOrderDetail` requires `null` for account Orders and `{credentialVersion}` for guest Orders. The confirm answer carries the same detail, so `staffOrdersApi.spec.ts` and `staffOrdersPages.spec.ts` assertions go through the updated helper. `@t34` and `@t44` are rerun. `rotateGuestCredential` in `guestTrackingSupport.ts` stays for Ticket 30 specs.
- **Rerun unchanged as focused guards:** `@t44`, `@t34`, `@t30`, `staffRoles`.

## Not applicable

AC2 prior recovery authorizations and AC3 SMS or email delivery have no store or adapter in the first release (implementation plan §7); E2E-45-01 asserts the regenerated Order's existing `outbox_events` and `notification_deliveries` rows (count, status, attempts; scoped by `order_id`, the shared cluster has other writers) are unchanged around a regeneration. Performance: payload bounds are asserted only by the client projection; load belongs to Ticket 59.

## Sanity

The sanity subset is **E2E-45-20** (Chrome and Edge), **N-45-01** and `npm run probe` against the test API. It is the post-merge check on `dev`.

## Commands

From the worktree's `frontend`, with cluster 55433 up and the fat jar built.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t45"
npx playwright test --grep "@cross-(08|25|30|33|34|44)-45"
npx playwright test --grep "E2E-45-20"                         # sanity
npx vitest run --project unit tests/guestPasswordSupport.test.ts
```

Before the story closes, run on Chrome and Edge: `@t45`, `@t44`, `@t34`, `@t30`, `staffRoles`, the backend focused tests named by the plan, `npm run verify` and N-45-01. After the merge into `dev`, run only the Sanity set.

## Verification

**Focused story-close run, 2026-12-08, `3fa0290` plus the Ticket 45 working changes.** Native Windows, cluster 55433, jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`, ports 18115/3115 busy in another session, so `MEDI_WISH_TEST_PORT_SHIFT=30` (18145/3145; no code change); `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set. Playwright and the build never ran together.

| Command (from `frontend` unless noted) | Result |
| --- | --- |
| Backend unit (`backend`): `.\mvnw.cmd -o -q test` | 1,633 passed |
| Backend IT (`backend`), throwaway `TEST_DB_*` role: `.\mvnw.cmd -o verify "-Dtest=NoSuchTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=GuestPassword*IT,StaffOrder*IT,Guest*IT" "-Dspring-boot.repackage.skip=true"` (role dropped afterwards) | 57 passed |
| `npm run lint`, `npm run typecheck`, `npm run build` | clean; build passed |
| `npx vitest run` (unit, `TEST_DB_HOST`/`TEST_DB_PORT` set) | 99 files, 2,446 passed; the 4 focused files 127 passed |
| `npx playwright test --grep "@t45"` (Chrome and Edge) | 34 passed, 2 skipped (E2E-45-30 without `MEDI_WISH_DEMO_DIR`) |
| `npx playwright test --grep "@t34\|@t44\|@t30\|@cross-(08\|25\|30\|33\|34\|44)-45"` | 107 passed, 9 skipped (demo cases, Chrome-only cases on Edge) |
| `npx playwright test tests/browser/staffRoles.spec.ts` plus E2E-45-30 with `MEDI_WISH_DEMO_DIR` outside the repository | 118 passed; `steps.txt` 8 PASS lines per browser |
| N-45-01 and `npm run probe` under `startTestApi` (`MEDI_WISH_API_URL` set) | 2 passed, 0 skipped; liveness and readiness `up` |
| In-app browser walk-through (synthetic data on the test API and `next start`) | the section, dialog, inline validation errors and result panel read cleanly; focus moves to the result heading; the password shows once with a live region and **Done** removes it, reloads once and returns focus to **Regenerate**; 375 px and desktop have no overflow |

Review: five implementation review rounds (Sonnet reviewers); round 4 found one frontend gap (a new command id per dialog opening, fixed with a test), round 5 was clean on backend and frontend. Two minor round-5 notes stay open as follow-ups: re-enabling the fields after a refused retry that followed an uncertain answer, and the 64-character `request_id` bound.

Observation, not a Ticket 45 defect: in the desktop app's browser pane a command posted after the 10-second test access token expired got a `401` from refresh and signed out. Ticket 34's **Confirm** does the same there, while curl and Playwright Chrome/Edge refresh normally (`[200,200]`), so it is pane-specific and pre-existing; recorded as a follow-up.

**Post-merge sanity on `dev` (2026-12-08, merge `560fac0`, jar rebuilt with `mvnw -o -q -DskipTests package`, `MEDI_WISH_TEST_PORT_SHIFT=30`).** `npx playwright test --grep "E2E-45-20"`: 2 passed (Chrome 5.5 s, Edge 3.9 s). With an API started through `startTestApi` (throwaway 55433 schema, `MEDI_WISH_API_URL` set): the staffGuestPassword Node test (now `tests/guestOrders.integration.test.ts`) 2 passed (ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`. The API was stopped and its role, schema and folders removed.

## Deviations while writing the specs

- Reviewers ran on Sonnet because Opus and Fable were at their limit; the plans were written in this session; the backend changeset was started before the E2E review closed.
- The implementation review loop reached its 5-round limit with one clean round instead of two consecutive clean rounds.
- Notification side effects are asserted through the outbox only; the overlong note is checked as truncated by `maxlength`; the open dialog is asserted with `:modal`.
- `anyPassword` matches only a whole password token (`(?<![0-9A-Z-])…(?![0-9A-Z-])`), because adjacent Tracking Numbers joined in `textContent` gave a false match.
- E2E-45-05 pushes a `command` marker before the aborted record click (an aborted response fires no event); E2E-45-10, E2E-45-15 and the accessibility spec await the detail reload after **Done**, **Cancel** and Forward before navigating again.
- E2E-45-30 runs only with `MEDI_WISH_DEMO_DIR` set, like the earlier demos.
