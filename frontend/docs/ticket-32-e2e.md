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
- **The option is global state** and isolation relies on `workers: 1` (`playwright.config.ts`). Every case that depends on it uses `withGuestEmailOption(enabled, body)`, which records the prior value, sets it and restores it in `finally` even when the body fails. No case relies on the default. Ticket 25 spec files that enumerate guest checkout fields call `setGuestEmailOption(admin, false)` in `beforeAll` after recording the prior value, and restore it in `afterAll` (the helper restores when its body returns, so it cannot pin a whole file). Cases that write the setting through the UI or API (E2E-32-04, 05, 14, 20, 21, 30) also run inside `withGuestEmailOption`, and every `@t32` spec file has an auto `afterEach` fixture that resets the option to off (fixture teardown runs even after a test timeout, when a `finally` in the body may not).
- **Fresh Orders per case**, never shared across cases; the Ticket 45 cross case regenerates its own Order only.
- **Limiter budget.** Each send and each `/track` lookup takes one slot of the Ticket 30 `GuestLookupLimiter`, 5 per (Tracking Number, client) per `PT10M` (`application.yaml`), before the cap is checked; route-fulfilled or aborted sends take none. Each case stays within 5 slots per Order: E2E-32-01 2, 10 ≤3 (browser Order), 11 3 (routed states 0, the real send and its replay 2, one final `/track`), 15 cap Order 5 (four sends, one `/track`).
- Passwords, Tracking Numbers, mobiles and emails are never printed. Failures compare booleans (`expect(text.includes(password), 'the page shows the password').toBe(false)`); `expect` labels never interpolate a secret or address. Demo `steps.txt` has fixed phrases only.
- Capture files are read, never written; the password email file is expected to hold the password (it is the sent message) and is checked by booleans only.

## Fixtures and helpers

New `tests/browser/guestPasswordEmailSupport.ts`, leaf-like (imports `testApi.ts`, `checkoutSupport.ts`, `notificationStatus.ts`, `support.ts`), with a unit test `tests/guestPasswordEmailSupport.test.ts`:
- `guestEmailRoutes` (settings page, setting API, send API; from the plan);
- `syntheticCheckoutEmail()`;
- `readGuestEmailOption(session)`, `setGuestEmailOption(session, enabled)` over `ApiSession`, and `withGuestEmailOption(enabled)` that records and restores the prior value;
- `placeBoundGuestOrder(playwright, lines, recipient, {email?, http?, token?})`: like `placeGuestOrderThroughApi` (which disposes its context) but returns `{http, token, trackingNumber, password, body}` with the open `APIRequestContext` holding the binding cookie and CSRF token; given `{http, token}` it places another Order in that context (same binding, which the server re-sets unchanged) and does not create one; the caller disposes it. Its unit test covers both forms;
- `sendPasswordEmail(http, token, {commandId = randomUUID(), trackingNumber, password, ...overrides})` raw send; each refusal case names the context it uses (own binding, fresh context without binding, or another guest's binding);
- `passwordEmailsTo(directory, recipient)`: `capturedMessages` filtered to `channel` `EMAIL` and this recipient; `expectPasswordEmail(file, {recipient, password, trackingNumber})` checks the exact capture keys, recipient, and that the text holds the password and Tracking Number (booleans);
- `sendOutcomeRows(orderId)`: `psql` read of `guest_password_emails` returning count and `state` values only;
- `guestEmailCopy` (checkout label and hint, **Email it to me**, sent / failed / unknown / unavailable texts, **Try again**, settings heading, checkbox label, saved status) from `messages/en.json`;
- `passwordEmailUi(page)` (action, outcome status) and `guestEmailSettingsUi(page)` (heading, checkbox, **Save**, status);
- `isPasswordEmailRequest`, `passwordEmailResponseWhere` for request recording.

Edits to existing helpers: `checkoutSupport.ts` (`syntheticRecipient`, `fillRecipient`, `PlacementBody`, `expectPlacementBody` and `placeGuestOrderThroughApi` accept an optional email; key sets follow the plan), `checkoutUi` gains the email field.

Reuse: `checkoutSupport.ts` (`secretForms`, `tablesContaining`, `orderRowFingerprint`, `stubClipboard`, `guestPasswordPattern`, `loseCheckoutAnswer`, `recordCheckout`, `orderIdOf`, `csrfToken`), `notificationStatus.ts` (`capturedMessages`, `captureDirectoryFiles`, `awaitDeliveryState`, `notificationRowCounts`), `guestTrackingSupport.ts` (`trackOrder`, `expectTracked`, `expectRefusedTrack`, `credentialVersion`, `browserStoreText`, `unknownTrackingNumber`), `guestPasswordSupport.ts` (`regenerateFresh`, `placeRegenerationOrder`), `accountRecoverySupport.ts` (`holdNext`, `loseFirstResponse`, `recordPage`), `support.ts` (`signedInAdmin`, `signedInSuperAdmin`, `signedInModerator`, `registerThroughApi`), `testApi.ts` (`grantRole`, `removeRole`, `psql`, `apiLogPath`).

## Tags

`@t32` on every case, plus `@t32-T5`, `@t32-T6`, `@t32-T7` or `@t32-T8` by task. Cross-story cases carry `@cross-NN-32` explicitly. Extra tags: E2E-32-05 `@regression @security` (R1), E2E-32-06 `@regression @security` (R1 arbitrary address), E2E-32-10, 13, 14, 15 `@security`, E2E-32-11 and 12 `@regression`, E2E-32-20 `@smoke`, E2E-32-21 `@a11y @compat`.

## Spec files

| File | Cases |
| --- | --- |
| `guestPasswordEmailPages.spec.ts` | E2E-32-01, 02, 04, 05 |
| `guestPasswordEmailApi.spec.ts` | E2E-32-03, 06, API halves of 10, 14 and 15 |
| `guestPasswordEmailRegression.spec.ts` | E2E-32-10, 11, 12, 13, 14, 15 |
| `guestPasswordEmailSmoke.spec.ts` | E2E-32-20 (Chrome and Edge) |
| `guestPasswordEmailA11y.spec.ts` | E2E-32-21 |
| `guestPasswordEmailDemo.spec.ts` | E2E-32-30 |

## Browser and API cases

### T5: integration and contract

#### E2E-32-01 A guest emails the displayed password to the checkout email (AC2, AC3, AC5, I1)
Option on. In the browser a guest fills the cart, checks out with a synthetic email, places the Order and sees the Tracking Number and the once-only password P. **Email it to me** shows no address and there is no address input. Activating it sends exactly one request (recorded; body keys exactly `commandId, trackingNumber, password`), shows the sent alert, and the button is gone (no **Try again**). The capture directory then holds exactly one `EMAIL` file to the checkout email (`passwordEmailsTo`), which `expectPasswordEmail` accepts, and no `SMS` file holds any form of P (`secretForms`, normalized). The Order's `outbox_events` and `notification_deliveries` rows (scoped by `order_id`) are exactly the Ticket 26 ones: the `ORDER_PLACED` event and its SMS delivery, which reaches `SENT` (`awaitDeliveryState`), with no extra event or delivery for the password email. One `guest_password_emails` row, state `SENT`. P still opens the Order on `/track` (`expectTracked`) and the credential version is unchanged. Tags `@cross-25-32`, `@cross-26-32`, `@cross-30-32`. Layer: browser + API + DB + capture.

#### E2E-32-02 Checkout email field (O4, AC2)
Option on (`withGuestEmailOption(true)`). Guest checkout shows **Email (optional)** with its hint. Blank places the Order with no email (stored null). An invalid value (`a@`, spaces, 255 characters) shows an inline error linked by `aria-describedby`, moves focus to it and sends no placement request; Bengali or HTML-looking text in other fields is unaffected. A valid email is stored on that Order row only: `tablesContaining(email)` names only `orders` (no `users`, `addresses`, `outbox_events` or `guest_password_emails`), no account is created (`userCount` unchanged), and the account checkout page has no email field. With the option off (same helper) the guest field is absent. With the option on, `page.route` fails `GET /api/checkout/options` (one `500`, one abort): the field is absent and the Order still places with no `email` key (recorded body). By API, the same placement id with a different email answers `409 PLACEMENT_CONFLICT` and a replay with the same email returns the first Order without the password. Tag `@cross-25-32`. Layer: browser + API + DB.

#### E2E-32-03 Options, placement flag and send contract (AC2, AC3)
`GET /api/checkout/options` is exactly `{"passwordEmail":bool}` with `no-store` in both option states. Guest `201` `passwordEmail` matrix: on + email `true`, on + no email `false`, off + email `false`; the key is absent on a placement replay and on an account `201`; an account body with `email` → `400`. Option on, `placeBoundGuestOrder` with email, raw send (own context): `200` keys exactly `commandId, outcome, replayed` (`SENT`, `false`), no password, address or Tracking Number, `no-store` and `X-Request-ID`. Error answers are bounded `{code,message,requestId}` with `no-store`. Placement replay and `/api/guest-orders/current` never contain the email (D4). Layer: API.

#### E2E-32-04 Admin turns the option on and off on the settings page (AC1)
Admin opens **Store settings** from StaffHome: heading, the one card "Guest order password email", checkbox reflecting the API value, **Save** disabled until the checkbox changes. Toggle, **Save**: the success alert shows, **Save** is disabled again, a reload keeps the new value and the API reads it; toggle back the same way. Super Admin can do the same. No password-SMS option, no cutoff, fee or history card. Layer: browser + API.

#### E2E-32-05 Option off hides the action and refuses the send; ordinary notifications still go out (AC1, R1)
Option off. Browser: guest checkout has no email field; the placed view shows the password and no button. API: `placeBoundGuestOrder` with an email → `201 passwordEmail:false`; a send (own context) → `409 PASSWORD_EMAIL_UNAVAILABLE`, no `EMAIL` capture to that address after a bounded wait, no `guest_password_emails` row. Race: with the option on a guest places in the browser with an email; Admin turns it off through the API; the guest presses **Email it to me** → `409 PASSWORD_EMAIL_UNAVAILABLE`, the unavailable alert with no button, no capture. The Order's Ticket 26 SMS delivery still reaches `SENT` with exactly one capture file holding its Tracking Number on the SMS channel, and an account Order placed by a Customer with an email still gets its ordinary SMS and EMAIL deliveries `SENT`. Toggling (R1): for both Orders, `notificationRowCounts` and capture files are counted before, then the option is turned on and off, and after one worker poll interval the counts are unchanged (nothing resent). Tag `@cross-26-32`. Layer: browser + API + capture.

#### E2E-32-06 No checkout email, and no arbitrary address (AC2, R1)
Option on. A guest Order placed without an email shows no button; a send for it (own context) → `409 PASSWORD_EMAIL_UNAVAILABLE`, nothing captured. For an Order with an email, a body that adds `email`, `to`, `recipient` or any other key is `400 INVALID_REQUEST` and sends nothing; a valid request never reaches any address but the stored one (every new `EMAIL` capture file in the case has the checkout recipient). A guest who knows another Order's Tracking Number but not its password cannot reach that Order's email (covered with E2E-32-10). Layer: API + capture.

### T6: regression, security and recovery

#### E2E-32-10 Wrong password, wrong Order and a credential replaced by Ticket 45 (AC2, AC4)
API, option on, each with no capture and no `guest_password_emails` row: in guest A's own context a wrong password, an unknown Tracking Number, A's password with B's Tracking Number (B from guest B's context), and an account Order's Tracking Number each get `401 AUTHENTICATION_FAILED` with the same body; a fresh context with CSRF but no binding → `403 ACCESS_DENIED`; guest B's context sending A's correct credentials → `401`, same body as a wrong password. Browser: a guest places Order G with an email and keeps P0 displayed; a Moderator regenerates G (`regenerateFresh`, version 1→2). The guest presses **Email it to me** → `401`; the page shows the unavailable alert with no **Try again**, no capture to G's email, the version stays 2 (no further rotation), P0 is refused on `/track` and the staff-issued P1 opens it. Tag `@cross-45-32`, `@cross-30-32`. Layer: browser + API.

#### E2E-32-11 Lost answers, failure and uncertainty are honest and never rotate the password (AC4, I1)
One browser Order with an email, one page, in this order. (1) `page.route` fulfils the send with `200 outcome:"FAILED"`: the failed warn with **Try again**. (2) The route now fulfils `"UNKNOWN"`; **Try again** sends a new commandId and shows the uncertain warn with **Try again**. (3) The route now aborts; **Try again** sends a new commandId and shows the uncertain warn, not "sent". (4) Unroute and install `loseFirstResponse`; **Try again** sends the aborted step's commandId (same id), reaches the server and its answer is dropped: the uncertain warn with **Try again**, the password stays displayed and copyable (`stubClipboard`), exactly one `EMAIL` capture exists, and after a bounded wait no further request was made (no automatic retry). (5) **Try again** sends the same commandId → `200 {outcome:"SENT", replayed:true}`, the sent alert shows with no button, still one capture and one row. Steps 1–3 claim UI only; real `FAILED`/`UNKNOWN` server outcomes belong to backend IT C2/C3. The credential version and verifier fingerprint are read by `psql` throughout and stay unchanged; one `/track` at the end shows the password still opens the Order (limiter budget). Tag `@cross-30-32`. Layer: browser + API + capture.

#### E2E-32-12 After reload, Back or a replayed placement there is nothing to send (AC3, AC4)
After placing an Order with an email (option on), each of reload, Back then Forward, and leaving to `/` and returning: the page no longer shows the password or the email action, and no send request is made. A lost placement answer (`loseCheckoutAnswer`) then a retry shows Ticket 25's "already placed" notice with no password and no email action. The password is never in the URL, title, `localStorage`, `sessionStorage`, cookies, IndexedDB, Cache Storage or `history.state` (`browserStoreText`) while displayed or after; the checkout email is never in any browser store either. Tag `@cross-25-32`. Layer: browser.

#### E2E-32-13 Privacy of the password and the email (AC3)
After E2E-32-01's flow on a fresh Order: no table holds any form of the password except the verifier column (`tablesContaining(secretForms(P))`, positive control on the Tracking Number); the email appears only in `orders`; `guest_password_emails` holds no password, address or message text. The API log slice for the case holds no password form, email, mobile or Tracking Number (positive control: a known later line at the new offset). Console messages hold neither. No `SMS` capture file and no `outbox_events` payload holds the password. Layer: API + DB + log.

#### E2E-32-14 Only Admins change the setting (AC1)
API: anonymous `401` with `WWW-Authenticate: Bearer`; Customer, DeliveryPerson and Moderator `403 ACCESS_DENIED` on `GET` and `PUT`; non-JSON `415`; malformed body `400`; each leaves the value unchanged. Browser: a Moderator's StaffHome has no **Store settings** link, and opening the page URL as Moderator or Customer shows the same refusal as other `/admin` pages. An Admin demoted by a Super Admin after loading the page gets the expired-session or refused outcome on **Save**, as `staffRoles.spec.ts` asserts for other admin commands, and the value is unchanged. Tag `@cross-08-32`. Layer: API + browser.

#### E2E-32-15 Send input abuse, double submits and repeats (AC2, AC4)
API: missing or malformed Tracking Number or password, wrong types, non-object and `null` body, oversized body, non-JSON (`415`), non-UUID `commandId`, and a missing CSRF token (`403`): bounded errors with no echoed value and no capture. Cap (own context, new commandId each): sends 1–3 → `200`, the 4th → `429 TOO_MANY_ATTEMPTS` with no 4th capture; every capture has the checkout recipient; then one `/track` lookup on the same Tracking Number opens the Order (slot 5), proving the `429` came from the cap, not the limiter. Shared bucket: on a second Order a burst of wrong passwords reaches `429`, then `/api/guest-orders/lookup` for the same Tracking Number from the same address is also `429`, no capture. ID conflict: two further Orders placed in one context (`placeBoundGuestOrder` then again with its `{http, token}`); a send on the first, then its commandId sent on the second → `409 ID_CONFLICT`, no second capture. Browser: a double click sends one request (`holdNext`, request count); while held the button is disabled and `aria-busy`; after "sent" no button remains (D11). Layer: API + browser.

### T7: sanity, accessibility and layout

#### E2E-32-20 Smoke (sanity)
Option on through the Admin API helper. A guest places an Order with an email in the browser, activates the email action, sees the sent status; exactly one `EMAIL` capture file to that address holds the password (boolean). Failure checks: a Moderator writing the setting gets `403`, and an invalid checkout email shows the inline error and sends no placement. Restores the option. Runs on both projects (Chrome and Edge). Layer: browser + API + capture.

#### E2E-32-21 Keyboard, labels and layouts
Keyboard only: the checkout **Email** field has a visible label with "(optional)", `type="email"`, `autocomplete="email"`, and its error is linked; on the placed view **Email it to me** is reachable by Tab after the password and **Copy**, and each alert is announced (success `role="status"`, warn alerts as the shared `Alert` role) and is not shown by color alone. Settings page: the checkbox has a label with the help text, **Save** (disabled until changed) works by keyboard, the saved status is announced, focus ring visible. At 375 px checkout, the placed view and the settings page have no page-level horizontal scroll and 44 px targets; at 1280 px each is one view (since Ticket 38 the settings page leads with the cutoff card, so there **Save cutoff** is in the first view and the guest card's checkbox and **Save** fit in one view). Layer: browser.

#### E2E-32-30 UAT demo
Tag `@t32-T8`; every option change goes through `withGuestEmailOption`; follows `guestPasswordDemo.spec.ts` (`test.setTimeout(600_000)`, `MEDI_WISH_DEMO_DIR` outside the repository, `steps.txt` per browser project with the revision and fixed-phrase PASS lines, never a Tracking Number, mobile, email or password): Admin turns the option on, a guest places an Order with an email and emails the password, the capture shows one email, the guest tracks with the password; Admin turns the option off and a new guest Order shows no action while its SMS is still sent; a Moderator cannot open the settings page. Layer: browser + API.

## Node integration test

N-32-01 the guestPasswordEmail Node test (now `tests/guestOrders.integration.test.ts`) (vitest `integration` project, under `startTestApi`): the client functions of `src/lib/checkout.ts` and `src/lib/storeSettings.ts` against the real API. With `MEDI_WISH_TEST_SCHEMA` set, an Admin enables the option, a guest Order with an email is placed and the send maps to the sent result; it then restores the option. Always runs: a refused send (unknown Tracking Number) and a Customer setting write map to their bounded error keys.

## Owned by unit and backend IT

Option and authorization guards, destination checks, transient-message classification and failure-state mapping (U1); the strict body matrix; the email template and `toString` secrecy; restart after a failed send proving nothing is replayable and the held password stays valid (I1, real PostgreSQL and migrations, controlled failing and indeterminate adapter); real `FAILED`/`UNKNOWN`/`SENDING` outcomes (C2, C3); parallel same-command sends (C4); the migration for `orders.guest_email`, `store_settings` and `guest_password_emails` (empty DB and upgrade from `045`, C8); log-line checks. Client units cover the checkout email validation, the confirmation action states and the settings form. The E2E cases above exercise the same rules end to end and do not replace them.

## Cross-story cumulative cases

| Tag | Stories | Shared contract | Case |
| --- | --- | --- | --- |
| `@cross-25-32` | 25 checkout | Email is placement input; once-only display; replay shows no password and no email action | E2E-32-01, 02, 12 |
| `@cross-26-32` | 26 notifications | Ordinary SMS/EMAIL deliveries unchanged and independent of the option; the password email uses no outbox | E2E-32-01, 05 |
| `@cross-30-32` | 30 guest tracking | The same password keeps opening `/track` after sent, failed or uncertain sends | E2E-32-01, 10, 11 |
| `@cross-45-32` | 45 regeneration | A regenerated credential refuses a send with the old password (`401`, unavailable alert); no extra rotation | E2E-32-10 |
| `@cross-08-32` | 08 staff roles | Demotion revokes the settings write | E2E-32-14 |

## Existing specs affected

- **Edit:** `checkoutSupport.ts` key sets for the optional email and the `passwordEmail` key of the guest `201` (`expectPlacementBody`, `expectPlacementResponse`, placement helpers) and its unit test `tests/checkoutSupport.test.ts` (guest `201` fixtures gain `passwordEmail`; add refusals for a guest `201` without it and for it on a replay or account answer; cover `placeGuestOrderThroughApi` with the optional email); `checkoutPages.spec.ts` and `checkoutA11y.spec.ts` where they enumerate guest checkout fields set the option off in `beforeAll` and restore it in `afterAll` (`setGuestEmailOption`); `matrix.spec.ts` walks the new Admin settings page; `staffRoles.spec.ts` if it enumerates admin navigation links. `orderNotificationsApi.spec.ts` (E2E-26-01) needs no change: its capture scans are scoped to its own Order's password and Tracking Number.
- **Rerun unchanged as focused guards:** `@t25`, `@t26`, `@t30`, `@t33` (accountOrders*), `@t34` (staffOrders*), `@t44` (guestOrders*, `guestOrdersSupport.ts`), `@t45`, `staffRoles`, `privacy`; `@t33`, `@t34` and `@t44` use the edited placement helpers and D4's projections.

## Not applicable

Password SMS: removed by Q36; E2E-32-01 and 05 assert no `SMS` capture file holds a password. Real provider sandbox: no real email provider exists (Ticket 26 D2); external signoff stays with Tickets 57/60 and cannot be claimed from the capture adapter. Performance: query counts are owned by backend C1 (plan §7); latency belongs to Ticket 59.

## Sanity

The sanity subset is **E2E-32-20** (Chrome and Edge), **N-32-01** and `npm run probe` against the test API. It is the post-merge check on `dev`.

## Commands

From the worktree's `frontend`, with cluster 55433 up and the fat jar built (`.\mvnw.cmd -o -q -DskipTests package`).

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t32"
npx playwright test --grep "@cross-(08|25|26|30|45)-32"
npx playwright test --grep "E2E-32-20"                         # sanity
npx vitest run --project unit tests/guestPasswordEmailSupport.test.ts
```

Before the story closes, run on Chrome and Edge: `@t32`, `@t25`, `@t26`, `@t30`, `@t33`, `@t34`, `@t44`, `@t45`, `staffRoles`, `privacy`, the backend focused tests named by the plan, `npm run verify` and N-32-01 with `npm run probe` under `startTestApi`. After the merge into `dev`, run only the Sanity set.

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

Open: the two Edge timeouts stop with the page idle at the end of the case (after sign-out, and after the last Forward exit). Both cases end with `recordPage(...).settled()`, which waits on every recorded `response.text()`. A body read that never settles after a navigation is the likely cause, but it is unconfirmed. It is intermittent and pre-existing harness behavior (Tickets 34 and 45), and each case passes alone, so it is recorded as a follow-up, not a Ticket 32 failure.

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
