# Ticket 32 E2E test plan

A guest emails the just-displayed Guest Access Password once to the checkout email, behind an Admin-only setting; branch `ticket-32-guest-password-email` cut from `dev` at `a10c29b` (Tickets 25, 26, 30, 33, 34, 44 and 45 merged). **Status: plan written 2026-12-08; specs written test-first and run 2026-12-09 (see Verification).**

Sources: story `32-guest-email.md` (AC1–AC6, U1, I1, R1, the required-test table, cumulative checkpoint), sub-tickets 32.T1–T8, `TESTING.md`, `WORKFLOW.md`, spec §"Order and credential boundaries" (`spec.md` ~line 116), `DECISIONS.md` Q9 as amended by Q36, ADR-0030, Ticket 25 plan item O4 (the checkout email field deferred to this ticket), designs `checkout.html`, `order-confirmation.html` and `admin-settings.html`, handoffs for Tickets 25, 26, 30 and 45.

## Contract source

The implementation plan `32-implementation-plan.md` (ticket-drafts folder; sections 3–4, D1–D14) is the contract; on any conflict the plan wins and this page is updated. Owner defaults applied: cap 3 sends per Order plus the shared Ticket 30 limiter, field hidden when the option is off, guests stay SMS-only for Ticket 26, no staff view, no change history (only `store_settings.updated_at`/`updated_by`), option default off.

| Item | Behavior under test |
| --- | --- |
| Checkout | Guest checkout shows **Email (optional)** (`type="email"`, `autocomplete="email"`, hint) only when public `GET /api/checkout/options` → `{"passwordEmail":true}` (`no-store`; a failed read hides it) (D5a, D12). Body key `email` (trimmed, lower-cased, ≤254) stored in `orders.guest_email`; account body with `email` → `400`; same placement id with another email → `409 PLACEMENT_CONFLICT` (D3). Guest `201` gains `passwordEmail` = option on at placement **and** email stored; absent on replays and account answers (D5b) |
| Setting | `/admin/settings`, one card "Guest order password email": checkbox, **Save** disabled until changed (D13); `GET`/`PUT /api/admin/settings/guest-password-email` `{"enabled":bool}`, Admin only (Moderator `403`, anonymous `401`), Bearer, JSON only (D2). StaffHome Admin link **Store settings** |
| Confirmation | Secondary button **Email it to me** under the password when `passwordEmail` and the password is in state; no address shown or typed (D11, section 8). Alerts: `SENT` success; `FAILED` and `UNKNOWN` warn + **Try again** (new commandId); no answer/5xx/unreadable answer shows the `UNKNOWN` warn and keeps the same commandId for **Try again** (replay); `401`, `409 PASSWORD_EMAIL_UNAVAILABLE`, `429` and any other bounded error (`403`, `400`, `415`, `409 ID_CONFLICT`) warn "Email isn't available…" with no button |
| Send | `POST /api/checkout/guest-orders/password-email`, CSRF, binding cookie `MW_GUEST_CHECKOUT`, body exactly `{commandId, trackingNumber, password}` → `200 {commandId, outcome, replayed}`, `no-store`. Errors: `400`, `401 AUTHENTICATION_FAILED` (unknown/foreign/account Order, wrong or replaced password), `403 ACCESS_DENIED` (CSRF or binding), `409 ID_CONFLICT`, `409 PASSWORD_EMAIL_UNAVAILABLE`, `415`, `429 TOO_MANY_ATTEMPTS` (shared limiter or cap 3) (D6, D7). No outbox or delivery row; one `guest_password_emails` row per non-replayed send (D9); no retry; password never rotated |
| Off | Field and button hidden; a send is `409 PASSWORD_EMAIL_UNAVAILABLE`; Ticket 26 ordinary notifications unchanged |
| Out of scope | Password SMS (removed by Q36), OTP recovery (Tickets 31/63, on hold), sending to any other address, resend after the display is lost, real email provider and sandbox (Tickets 57/60) |

## Environment and ports

As for [Ticket 45](ticket-45-e2e.md#environment-and-ports): cluster 55433, test API 18115 and site 3115 started by `testApi.ts`, `$env:MEDI_WISH_TEST_PORT_SHIFT` for the run only when a port is busy (reverted before commit), never stop another worktree's process, never run `npm run verify` alongside Playwright. The API runs with the Ticket 26 `capture` provider (`APP_NOTIFICATIONS_PROVIDER=capture`); the run-owned capture directory is read through `MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR`. Playwright runs with `workers: 1`, which the global-setting isolation below relies on.

## Test data and isolation

- All data is synthetic. Guest Orders come from the browser checkout or `placeGuestOrderThroughApi` extended with an optional email; each Order has a fresh mobile (`syntheticMobile()` via `syntheticRecipient`) and a fresh email `syntheticCheckoutEmail()` on the reserved `example.test` domain, so capture files are matched to one case by recipient.
- **The option is global state** and isolation relies on `workers: 1` (`playwright.config.ts`). Every case that depends on it uses `withGuestEmailOption(session, enabled, body)`, which records the prior value, sets it and restores it in `finally` even when the body fails. No case relies on the default. `checkout.spec.ts` pins the option off for the whole file with `pinGuestEmailOptionOff` (`withGuestEmailOption` restores when its body returns, so it cannot pin a whole file). The `test` of the `@t32` cases has an auto fixture that resets the option to off after each test (fixture teardown runs even after a test timeout, when a `finally` in the body may not).
- **Fresh Orders per case**, never shared across cases.
- **Limiter budget.** Each send and each `/track` lookup takes one slot of the Ticket 30 `GuestLookupLimiter`, 5 per (Tracking Number, client) per `PT10M` (`application.yaml`), before the cap is checked; route-fulfilled or aborted sends take none. Each case stays within 5 slots per Order.
- Passwords, Tracking Numbers, mobiles and emails are never printed. Failures compare booleans (`expect(text.includes(password), 'the page shows the password').toBe(false)`); `expect` labels never interpolate a secret or address.
- Capture files are read, never written; the password email file is expected to hold the password (it is the sent message) and is checked by booleans only.

## Fixtures and helpers

New `tests/browser/guestPasswordEmailSupport.ts`, leaf-like (imports `testApi.ts`, `checkoutSupport.ts`, `notificationStatus.ts`, `support.ts`), unit-tested by `tests/guestHelpers.test.ts`:
- `guestEmailRoutes` (settings page, setting API, send API; from the plan);
- `syntheticCheckoutEmail()`;
- `readGuestEmailOption(session)` and `withGuestEmailOption(session, enabled, body)` over `ApiSession`, which records and restores the prior value; `pinGuestEmailOptionOff(test)` for a whole spec file;
- `passwordEmailsTo(directory, recipient)`: `capturedMessages` filtered to `channel` `EMAIL` and this recipient; `expectPasswordEmail(file, {recipient, password, trackingNumber})` checks the exact capture keys, recipient, and that the text holds the password and Tracking Number (booleans);
- `sendOutcomeRows(orderId)`: `psql` read of `guest_password_emails` returning count and `state` values only;
- `guestEmailCopy` (checkout label and hint, **Email it to me**, sent / failed / unknown / unavailable texts, **Try again**, settings heading, checkbox label, saved status) from `messages/en.json`;
- `passwordEmailUi(page)` (action, outcome status) and `guestEmailSettingsUi(page)` (heading, checkbox, **Save**, status);
- `isPasswordEmailRequest`, `passwordEmailResponseWhere` for request recording.

Edits to existing helpers: `checkoutSupport.ts` (`syntheticRecipient`, `fillRecipient`, `PlacementBody`, `expectPlacementBody` and `placeGuestOrderThroughApi` accept an optional email; key sets follow the plan), `checkoutUi` gains the email field.

Reuse: `checkoutSupport.ts` (`secretForms`, `tablesContaining`, `orderRowFingerprint`, `stubClipboard`, `guestPasswordPattern`, `loseCheckoutAnswer`, `recordCheckout`, `orderIdOf`, `csrfToken`), `notificationStatus.ts` (`capturedMessages`, `captureDirectoryFiles`, `awaitDeliveryState`, `notificationRowCounts`), `guestTrackingSupport.ts` (`trackOrder`, `expectTracked`, `expectRefusedTrack`, `credentialVersion`, `browserStoreText`, `unknownTrackingNumber`), `guestPasswordSupport.ts` (`regenerateFresh`, `placeRegenerationOrder`), `accountRecoverySupport.ts` (`holdNext`, `loseFirstResponse`, `recordPage`), `support.ts` (`signedInAdmin`, `signedInSuperAdmin`, `signedInModerator`, `registerThroughApi`), `testApi.ts` (`grantRole`, `removeRole`, `psql`, `apiLogPath`).

## Tags

Each present case carries `@t32` and task tags (`@t32-T5` to `@t32-T7`). The cases share `guestOrderAccess.spec.ts` with the Ticket 30 cases.

## Browser cases

Ticket 71 merged the browser specs. These are the present cases for this ticket; the Ticket 71 coverage map (`71-coverage-map.md`, ticket-drafts folder) says where each earlier case is proved now.

| Case | Spec | Browsers | Tags (all also `@t32`) | Proves |
| --- | --- | --- | --- | --- |
| E2E-32-01 | [`guestOrderAccess.spec.ts`](tests/browser/guestOrderAccess.spec.ts.md) | Chrome, Edge | `@t32-T5 @t32-T6 @smoke @regression @security @cross-25-32 @cross-26-32 @cross-30-32` | a guest gives an email, places the Order, sends the shown password once, and tracks with it (AC2, AC3, AC5) |
| E2E-32-04 | `guestOrderAccess.spec.ts` | Chrome, Edge | `@t32-T5 @t32-T6 @regression @security @cross-26-32` | an Admin turns the option on and a Super Admin turns it off; checkout follows and an open confirmation can no longer send (AC1) |
| E2E-32-21 | `guestOrderAccess.spec.ts` | Chrome, Edge | `@t32-T7 @a11y @compat` | the email field, the email button and the settings page work by keyboard at 375 and 1280 px (AC6) |

## Node integration test

N-32-01 the guestPasswordEmail Node test (now `tests/guestOrders.integration.test.ts`) (vitest `integration` project, under `startTestApi`): the client functions of `src/lib/checkout.ts` and `src/lib/storeSettings.ts` against the real API. With `MEDI_WISH_TEST_SCHEMA` set, an Admin enables the option, a guest Order with an email is placed and the send maps to the sent result; it then restores the option. Always runs: a refused send (unknown Tracking Number) and a Customer setting write map to their bounded error keys.

## Owned by unit and backend IT

Option and authorization guards, destination checks, transient-message classification and failure-state mapping (U1); the strict body matrix; the email template and `toString` secrecy; restart after a failed send proving nothing is replayable and the held password stays valid (I1, real PostgreSQL and migrations, controlled failing and indeterminate adapter); real `FAILED`/`UNKNOWN`/`SENDING` outcomes (C2, C3); parallel same-command sends (C4); the migration for `orders.guest_email`, `store_settings` and `guest_password_emails` (empty DB and upgrade from `045`, C8); log-line checks. Client units cover the checkout email validation, the confirmation action states and the settings form. The E2E cases above exercise the same rules end to end and do not replace them.

## Cross-story cumulative cases

| Tag | Stories | Shared contract | Case |
| --- | --- | --- | --- |
| `@cross-25-32` | 25 checkout | Email is placement input; once-only display | E2E-32-01 |
| `@cross-26-32` | 26 notifications | Ordinary SMS/EMAIL deliveries unchanged and independent of the option | E2E-32-01, 04 |
| `@cross-30-32` | 30 guest tracking | The same password keeps opening `/track` after a send | E2E-32-01 |

## Existing specs affected

- **Edit:** `checkoutSupport.ts` key sets for the optional email and the `passwordEmail` key of the guest `201` (`expectPlacementBody`, `expectPlacementResponse`, placement helpers); `checkout.spec.ts` pins the option off (`pinGuestEmailOptionOff`); `matrix.spec.ts` walks the new Admin settings page; `staffRoles.spec.ts` if it enumerates admin navigation links.
- **Rerun unchanged as focused guards:** `@t25`, `@t30`, `@t33` (`accountOrders.spec.ts`), `@t34` (`staffOrders.spec.ts`), `@t44` and `@t45` (`guestOrders.spec.ts`), `staffRoles.spec.ts`, `privacy.spec.ts`.

## Not applicable

Password SMS: removed by Q36. Real provider sandbox: no real email provider exists (Ticket 26 D2); external signoff stays with Tickets 57/60 and cannot be claimed from the capture adapter. Performance: query counts are owned by backend C1 (plan §7); latency belongs to Ticket 59.

## Sanity

The sanity subset is **E2E-32-01** (the `@smoke` case, Chrome and Edge), **N-32-01** and `npm run probe` against the test API. It is the post-merge check on `dev`.

## Commands

From the worktree's `frontend`, with cluster 55433 up and the fat jar built (`.\mvnw.cmd -o -q -DskipTests package`).

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t32"
npx playwright test --grep "@cross-(25|26|30)-32"
npx playwright test --grep "E2E-32-01"                         # sanity
npx vitest run --project unit tests/guestHelpers.test.ts
```

Before the story closes, run on Chrome and Edge: `@t32`, `@t25`, `@t30`, `@t33`, `@t34`, `@t44`, `@t45`, `staffRoles.spec.ts`, `privacy.spec.ts`, the backend focused tests named by the plan, `npm run verify` and N-32-01 with `npm run probe` under `startTestApi`. After the merge into `dev`, run only the Sanity set.

## Verification

**Focused run, 2026-12-09, `7824095` plus uncommitted fixes.** Native Windows, Node 24.21.0, cluster 55433, jar built at `7824095` (`.\mvnw.cmd -o -q -DskipTests package`; no backend change since), ports 18115/3115 free (no `MEDI_WISH_TEST_PORT_SHIFT`); `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set. Playwright and the build never ran together.

| Command (from `frontend`) | Result |
| --- | --- |
| `npx playwright test --grep "@t32"` (first run) | 36 passed, 2 failed, 2 skipped: E2E-32-02 on Chrome and Edge (test defect, see below) |
| `npx playwright test --grep "E2E-32-02"`, then `--grep "@t32"` again | 2 passed; then 38 passed, 2 skipped (E2E-32-30 without `MEDI_WISH_DEMO_DIR`) |
| N-32-01 the guestPasswordEmail Node test (now `tests/guestOrders.integration.test.ts`) and `npm run probe` under `startTestApi` (`MEDI_WISH_API_URL` set) | 2 passed, 0 skipped; `{"liveness":"up","readiness":"up"}`; API stopped, role and folders removed |
| `npx playwright test --grep "@cross-(08\|25\|26\|30\|45)-32\|@t25\|@t26\|@t30\|@t33\|@t34\|@t44\|@t45"` (202 tests, run twice) | each run 189 passed, 12 skipped (demo cases and Chrome-only cases on Edge), 1 failed: a different Edge-only test timed out each time (E2E-34-14 at 240 s, then E2E-45-10 at 420 s), both late in the run and not Ticket 32 code |
| `--grep "E2E-34-14" --repeat-each 2`; `--grep "E2E-45-10" --repeat-each 3` | 4 passed; 6 passed (about 5 s each on Chrome and Edge) |
| `npx playwright test tests/browser/staffRoles.spec.ts tests/browser/privacy.spec.ts tests/browser/matrix.spec.ts` | 70 passed |
| `npm run verify` (lint, typecheck, unit, build) | clean; 102 files, 2,510 unit tests passed; build passed |

Defect found and fixed: E2E-32-02 failed at "the card has an Add button". Its invalid-email and option-off steps open checkout without placing, so the Product stays in the tab's guest cart and the next step's card shows the stepper instead of **Add**. The app is right (the cart lasts for the tab); the spec now empties the cart (`sessionStorage` key `cartStorageKey`) after those two steps. No assertion changed.

Open: the two Edge timeouts stop with the page idle at the end of the case (after sign-out, and after the last Forward exit). Both cases end with `recordPage(...).settled()`, which waits on every recorded `response.text()`. A body read that never settles after a navigation is the likely cause, but it is unconfirmed. It is intermittent and pre-existing harness behavior (Tickets 34 and 45), and each case passes alone, so it is recorded as a follow-up, not a Ticket 32 failure. Addressed by Ticket 71 ([`bodyReads.ts`](tests/browser/bodyReads.ts.md)).

**In-app browser check, 2026-12-09, same build.** The test stack ran on 18115/3115 with a synthetic Admin and Product. Desktop: `/admin/settings` showed one card with Save disabled until the box changed; saving showed **Setting saved.** At 375 px, guest checkout showed **Email (optional)** with its hint, the Order placed view showed **Email it to me** under the password, and pressing it showed the sent status and removed the button. Desktop: an invalid email blocked placement with an inline field error, and an Order placed with no email showed no button. The console had no errors from these pages; the one 401 came from the session check after sign-out.

**Sanity on `dev` `bd044a3`, 2026-12-09.** Jar rebuilt in the main checkout (`.\mvnw.cmd -o -q -DskipTests package`). `npx playwright test --grep "E2E-32-20"`: 2 passed (Chrome, Edge). N-32-01 under `startTestApi`: 2 passed. `npm run probe`: `{"liveness":"up","readiness":"up"}`. The frontend server printed one Next error `digest` block during the Playwright build/start; nothing failed and it was not investigated.

**After reverting Ticket 27, 2026-12-09, branch `revert-ticket-27-online-payment` at `dc84713`.** Release 1 is cash on delivery only, so Ticket 27 (merge `bcaf700`) was reverted; Ticket 32's backend and frontend are back to its own pre-Ticket-27 tip `e9b3487`. Cluster 55433, jar rebuilt (`.\mvnw.cmd -o -q -DskipTests package`), ports 18115/3115 free.

| Command | Result |
| --- | --- |
| `.\mvnw.cmd -o test` (backend) | 1,657 run, 0 failures |
| Backend ITs `Checkout*IT`, `ConcurrentCheckoutIT`, `GuestPassword*IT`, `GuestOrderSearch*IT`, `OrderMigrationIT`, `GuestOrderCredentialMigrationIT`, `OrderConfirmationMigrationIT`, `UserProfileIT`, `ConfigurationIT` (cluster 55432) | 95 run, 0 failures |
| `npm run typecheck`, `npm run lint`, `npm run test:unit` (with `TEST_DB_HOST`/`TEST_DB_PORT`) | passed; 102 files, 2,510 tests |
| `npx playwright test --grep "@t25\|@t32\|@cross-(08\|25\|26\|30\|45)-32\|@t30\|@t33\|@t34"` | 146 passed, 9 skipped, 1 failed: E2E-32-02 on Chrome (error not captured) |
| `npx playwright test --grep "E2E-32-02"` | 2 passed (Chrome, Edge) |

The E2E-32-02 Chrome failure did not repeat alone and is recorded as intermittent with an unconfirmed cause.

**Sanity on `dev` `bc8a6eb` (the revert merge), 2026-12-09.** Jar rebuilt in the main checkout. `npx playwright test tests/browser/checkoutSmoke.spec.ts tests/browser/guestPasswordEmailSmoke.spec.ts`: 4 passed (E2E-25-11 and E2E-32-20 on Chrome and Edge). Under `startTestApi`: `tests/checkout.integration.test.ts` and N-32-01 the guestPasswordEmail Node test (now `tests/guestOrders.integration.test.ts`) 2 files / 4 tests passed; `npm run probe`: `{"liveness":"up","readiness":"up"}`. Throwaway role dropped (0 `mw_%` roles or schemas left).
