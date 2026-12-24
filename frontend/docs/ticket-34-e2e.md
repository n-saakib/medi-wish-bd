# Ticket 34 E2E test plan

Review placed Orders and confirm preparation, branch `ticket-34-staff-order-review` cut from `dev` at `ac826ca` (Tickets 08, 25, 26 and 33 merged). **Status: plan drafted on 2026-12-08 and aligned the same day with the implementation plan (§4, §4.4 including the `415` content-type answer, §7, §8.4 and the 2026-12-08 owner answers; review round 3 of the plan applied: one `409 STALE_UPDATE`, restart owner). The specs, `staffOrdersSupport.ts`, its unit test and N-34-01 were written test-first on 2026-12-08 (see Deviations); the browser specs and N-34-01 fail until the feature exists and have not been run against a server.**

Sources: story `34-staff-orders.md` (AC1–AC6, U1, I1, R1, the required-test table and the cumulative checkpoint), sub-tickets 34.T1–T8, `TESTING.md` and `WORKFLOW.md` (ticket-drafts folder), `spec.md`, `CONTEXT.md` (Admin, Moderator, Manual Order Review), `ORDER-LIFECYCLE.md` (fulfillment states, manual review gate), `DECISIONS.md` (S6 one role with inherited permissions, R2 password-only staff sign-in, Q27, Q37), `ACCEPTANCE-CASES.md` (Moderator boundaries), the Ticket 26 plan §2.4 (later notification events) and the staff designs `staff-orders.html` and `staff-order-detail.html`.

## Contract source

The implementation plan `34-implementation-plan.md` (ticket-drafts folder) is the contract; on any conflict it wins and this page is updated. Its §8.4 and the owner answers of 2026-12-08 (§13) settle the items below.

| Item | Contract (plan section) |
| --- | --- |
| Pages | Queue `/staff/orders`, detail `/staff/orders/{orderId}` (lower-case Order UUID), reached from an **Orders** link, first on `/staff` (§7.1) |
| API | `GET /api/staff/orders?status=&page=`, `GET /api/staff/orders/{orderId}`, `POST /api/staff/orders/{orderId}/confirm`, all `hasRole("MODERATOR")` and `no-store` (§4.1, D1). A Tracking Number never travels in a URL |
| Queue | Size 20; only the query keys `status` (`PLACED`, `CONFIRMED`, absent = All) and `page`. Placed sorts oldest first (`placedAt ASC, id ASC`), Confirmed and All newest first. Tab and page live in component state, so a reload returns to Placed page 0 with no query in the page URL (§4.2, D10, D16) |
| Item and detail | Item keys `id`, `trackingNumber`, `placedAt`, `orderType`, `status`, `review`, `paymentMethod`, `total`; detail keys as §4.3. Admin and Moderator get the same projection (D3, OQ3) |
| Confirm | Body exactly `{"version": n}`. Stale version, lost race, retried confirm or current version but not `PLACED` → `409 STALE_UPDATE`; success returns the Confirmed detail (§4.4, §4.5, D6, D7) |
| Confirmation step | Native `<dialog>` "Confirm this order?" stating the supply and payment-arrangement check, **Confirm order** and **Cancel**; no checkbox or note (§7.3, OQ2) |
| Notification | `ORDER_CONFIRMED`, **email only** (no SMS). The confirm transaction writes the outbox row only for an account Order whose user has an email at confirm time; a guest Order or an account without an email gets no event, no delivery and no capture. Email subject "Your Medi Wish order {0} is confirmed" (§13 owner answers; lead decision 2026-12-08) |
| Copy | Tabs "Placed", "Confirmed", "All"; review "Review pending" / "Not needed"; payment "Cash on Delivery · not collected"; success live region "Order confirmed."; after any `409` the dialog closes, the detail reloads and a neutral alert `staffOrders.stale` reads "This order changed after you opened it. The latest version is shown."; after a network failure or invalid response (a lost answer) the detail reloads and, when it is Confirmed by the signed-in user, the alert is `staffOrders.confirmWentThrough` "Your confirmation went through."; load failure alert with **Try again**, which reloads the detail and never re-sends the confirm (the staff member presses **Confirm order** again). There is no Refresh control. The Customer side shows status text only (§7.2, §7.3, OQ4) |

Accepted behavior:
- Admin and Moderator (and so Admin through inheritance, S6) see every placed Order, guest and account; Customer, DeliveryPerson, guests and anonymous callers do not.
- Confirm moves `Placed → Confirmed` only, after the staff member's manual supply and payment-arrangement check. COD stays uncollected; nothing records a collection.
- Status, the status-change audit row and (for an account Order with an email) the notification intent commit in one transaction. A stale or competing confirm changes nothing. The accepted lines, prices, totals and delivery snapshot never change.
- Fulfillment status, Manual Order Review state and payment state are separate. An Order with a `requireValidation` line stays review-pending after confirmation, for later dispatch gating (Ticket 37, 40).
- A Moderator gets only order-level contact and content: no address book, no full profile, no combined registered-account history, no pricing or user administration (CONTEXT Moderator, Q27, Q37).

## Environment and ports

As for [Ticket 25](ticket-25-e2e.md#environment) and [Ticket 26](ticket-26-e2e.md#environment): native Windows, PostgreSQL 18 UTF-8 test cluster **55433**, the jar started by [`testApi.ts`](tests/browser/testApi.ts.md) on a run-owned role and schema with the `capture` notification provider.

- **Ports.** The test API uses **18115** and the site **3115** (outage sites 3116–3118). Other worktrees share them; a parallel session owns Ticket 30. If either port is busy, do not wait and never stop the other process: set `$env:MEDI_WISH_TEST_PORT_SHIFT='100'` (any free offset 1–1000) for the run only. Nothing is edited, so nothing needs reverting before a commit; unset the variable afterwards and before unit runs.
- Access tokens last 10 s, so every staff case crosses a token refresh and every poll signs in again inside its loop.
- Never run `npm run verify` and Playwright together (both build `.next`). Never run Maven while an API started from the jar runs. An API started by hand needs `APP_CHECKOUT_DELIVERY_FEE='17.25'` and the three `APP_NOTIFICATIONS_*` settings.

## Test data and isolation

- All data is synthetic and created per test: Products, Customers, recipients, staff. Staff are registered through the API and given their single role in SQL (`grantRole`), then sign in with the password only (Ticket 62 removed staff MFA) and land on `/staff`.
- **The staff queue is global.** One schema serves the whole serial run (`workers: 1`), so earlier tests' Orders are in the queue. No case asserts an absolute count or a fixed row position. Each case names its own Orders by Tracking Number and finds them through the API (`findInQueue` walks pages until `totalItems`), then compares the UI with an API page read immediately before, with no other writer running. Placed sorts oldest first, so a new Order sits on the last Placed pages: the UI finds a row with `queueUi.showRow(trackingNumber, status)`, which takes `findInQueue`'s page index and presses **Next** until the row shows (as `showCategory` in `catalogSupport.ts`). No case relies on page 1 of any tab for its own Orders.
- Pagination needs more than one page: case 03 tops the Placed tab up with API guest Orders until `totalItems` exceeds one page, and records how many it added.
- Database checks scope by Tracking Number (`storedOrders`, `notificationRowCounts`, new per-Order audit, version and event readers), never by table totals. Immutability compares `orderSnapshot` with `status` (and the version column) set aside; `orderRowFingerprint` is never used, because it counts outbox rows that Ticket 26 processes.
- **Capture baselines.** A capture-folder file list is taken only after every fixture Order's `ORDER_PLACED` deliveries are `SENT` (`awaitDeliveryState` filtered to `ORDER_PLACED`), because the placement SMS and email hold the Tracking Number and arrive asynchronously. A confirmation email is matched by exact subject equality with "Your Medi Wish order {Tracking Number} is confirmed"; the placement subject "Your Medi Wish order {Tracking Number}" is a prefix of it.
- Ticket 26's worker updates `notification_deliveries` asynchronously; `tableFingerprints` already leaves it out. Read-only checks also leave out the session tables and `outbox_events`.
- Role changes made by a case (11) are undone in `finally`, as Ticket 33 restores account states.

## Fixtures and helpers

**Reused, not copied:**
- Staff and sessions: `registerThroughApi`, `signIn`, `signInStaff`, `signedInModerator`, `signedInAdmin`, `signedInSuperAdmin` (`support.ts`); `staffContext(browser, role)`, `test` (`actors`, `api`), `activeProduct`, `medicineDraft` (`requireValidation: true` for a flagged Product), `createCategory`, `updateProduct`, `priceProduct`, `tabTo`, `expectApiError` (`catalogSupport.ts`); `ApiSession`, `apiStaff`, `apiCustomer`, `apiSuperAdmin`, `changeRole`, `findUser`, `expectError`, `storedRoles` (`apiSession.ts`); `grantRole`, `removeRole`, `tableFingerprints`, `apiLogPath`, `psql`, `accessTokenLifetimeMs` (`testApi.ts`).
- Orders: `placeAccountOrderThroughApi`, `placeGuestOrderThroughApi`, `orderIdOf`, `storedOrders`, `syntheticRecipient`, `fillRecipient`, `checkoutUi`, `openCheckoutByLink`, `loseCheckoutAnswer`, `isPlacementRequest`, `expectPlacementResponse`, `secretForms`, `trackingNumberPattern` (`checkoutSupport.ts`); `seedCartProduct`, `cartApi`, `expectTargets`, `horizontalOverflow` (`cartSupport.ts`).
- History: `orderSnapshot`, `historyApi`, `historyUi`, `detailUi`, `expectSameNotFound`, `forbiddenOrderKeys`, `holdsAny` (`orderHistorySupport.ts`).
- Notifications: `notificationStatus`, `notificationStatusBody`, `awaitDeliveryState`, `capturedMessages`, `parseCapturedMessage`, `notificationRowCounts` (`notificationStatus.ts`).
- Network and privacy: `holdNext`, `loseFirstResponse`, `recordPage`, `storedText` (`accountRecoverySupport.ts`); `ProfileApi` (an `email: null` update clears the email), `setAccountState`, `syntheticMobile`, `urlScanText`, `encodedForms`, `accentColour` (`profileSupport.ts`); `AddressApi`, `syntheticAddress` (`addressSupport.ts`); `profileAccessRowIds`, `profileDetailFields` (`adminProfileSupport.ts`); `completeLogLines`, `hasStatusLog` (`storefrontSupport.ts`).

**New, `tests/browser/staffOrdersSupport.ts`** (not a spec; *names to align*), unit-tested by `tests/staffOrdersSupport.test.ts`:
- Contract constants from the plan: routes, page size, status and filter values, copy, exact key sets of the queue page, item and detail, and `forbiddenStaffOrderKeys` (Ticket 33's `forbiddenOrderKeys` without `genericName`, which plan §4.3 returns to staff, plus profile keys: `email`, `addresses`, `dateOfBirth`, `customerUserId`, guest verifier and binding fields). A `staffOrdersSupport.test.ts` unit row checks that the plan's §4.3 example detail passes `expectStaffOrderDetail`.
- `expectQueuePage(body, { page, status })` and `expectStaffOrderDetail(body, stored)`: pure checks of exact keys, money strings, `Z` instants, the sort order with its tie-break and, for a filtered page, the status of every item.
- `staffOrdersApi(session: ApiSession)`: `queue(query)`, `detail(orderId)`, `confirm(orderId, version)` and `raw(method, path, body?, headers?)` for malformed input. `findInQueue(session, trackingNumber, status)` walks pages and returns the item and its page index.
- SQL readers scoped by Tracking Number: `statusEvents(trackingNumber)` (the audit rows: from, to, actor username, time, Order version), `orderVersion(trackingNumber)` (the `orders.version` column) and `orderEventCounts(trackingNumber)` (outbox rows by event type). Unit rows cover their SQL text and parsing as for `storedOrders`.
- Page objects `queueUi(page)` (tabs, table, `row(trackingNumber)`, `showRow(trackingNumber, status)`, status/review/payment cells, pager, alert, **Try again**) and `staffDetailUi(page)` (status, review and type chips, lines, Delivery, Total, the Delivery details, Payment and History disclosures, **Confirm order**, the dialog, the success live region, the stale alert, the failure alert with **Try again**, the not-found view).
- Matchers `isQueueRequest`, `isStaffDetailRequest`, `isConfirmRequest` (`RequestMatch`) for `holdNext` and `loseFirstResponse`.

**Edits to existing helpers** (with their unit rows): `awaitDeliveryState` gains an optional event type, because today it returns the first delivery of a channel across all events (the `ORDER_PLACED` one); `expectHistoryPage`/`expectOrderDetail` and the Ticket 33 `HistoryItem` types accept `CONFIRMED` (see cross-story 33).

**Positive control.** Every case asserts something that only holds once the feature exists: a rendered queue row, a `200` detail holding the expected Order, a Confirmed status after reload. A `401`, `403`, `404` or a missing element alone never passes, and every refusal is paired with an accepted read or command in the same test.

## Tags

Each present case carries `@t34` and task tags (`@t34-T5`, `@t34-T6` or `@t34-T7`).

## Browser cases

Ticket 71 merged the browser specs. These are the present cases for this ticket; the Ticket 71 coverage map (`71-coverage-map.md`, ticket-drafts folder) says where each earlier case is proved now.

| Case | Spec | Browsers | Tags (all also `@t34`) | Proves |
| --- | --- | --- | --- | --- |
| E2E-34-01 | [`staffOrders.spec.ts`](tests/browser/staffOrders.spec.ts.md) | Chrome, Edge | `@t34-T5 @t34-T7 @smoke @cross-25-34 @cross-33-34` | a Customer checks out and a Moderator finds, opens and confirms the Order once (AC1, AC2, AC5) |
| E2E-34-02 | `staffOrders.spec.ts` | Chrome | `@t34-T5 @cross-08-34 @cross-26-34` | a second staff page confirms an Order that was already confirmed (AC3) |
| E2E-34-13 | `staffOrders.spec.ts` | Chrome | `@t34-T6 @recovery @cross-26-34` | the server confirms, the answer is lost, and the page reloads once and says it went through |
| E2E-34-11 | `staffOrders.spec.ts` | Chrome | `@t34-T6 @security @cross-03-34 @cross-08-34` | signed-out, Customer, DeliveryPerson and demoted visitors are kept out of the staff pages (AC1) |
| E2E-34-14 | `staffOrders.spec.ts` | Chrome, Edge | `@t34-T6 @regression @security @cross-08-34 @cross-12-34 @cross-13-34` | staff Order pages show only the delivery snapshot and leak nothing (AC1) |
| E2E-34-21 | `staffOrders.spec.ts` | Chrome, Edge | `@t34-T7 @a11y @compat @cross-25-34` | the queue, pager, detail and confirm dialog by keyboard at 375 px, laid out at 375 and 1280 px |
| E2E-38-02 | [`cancellation.spec.ts`](tests/browser/cancellation.spec.ts.md) | Chrome, Edge | `@t38 @t38-T5 @t34-T6 @regression @cross-30-38 @cross-40-38 @cross-44-38 @cross-30-34` | a guest sees a confirmed Order as Confirmed without a staff name (the former E2E-34-22) |

## Node integration test

**N-34-01**, `tests/staffOrders.integration.test.ts` (Vitest `integration`, under the harness): a Moderator finds an Order placed through the API on the Placed tab, reads it, confirms it and reads `CONFIRMED` in the history; a second confirm with the old version answers `409 STALE_UPDATE`. The Customer refusal is in `tests/refusals.integration.test.ts`.

## Cross-story cumulative cases

| Story | Tag | Cases | Shared contract and expected result |
| --- | --- | --- | --- |
| 03 sessions | `@cross-03-34` | E2E-34-11 | A staff session revoked by a role change is refused on the next request and the page goes to `/sign-in` |
| 08 staff roles | `@cross-08-34` | E2E-34-02, 11, 14 | Admin and Moderator both work the queue (S6 inheritance); DeliveryPerson and Customer refused; demotion revokes the sessions at once |
| 12 addresses | `@cross-12-34` | E2E-34-14 | Only the Order's delivery snapshot is shown |
| 13 full profiles | `@cross-13-34` | E2E-34-14 | Order review shows no full profile |
| 25 checkout | `@cross-25-34` | E2E-34-01, 21 | Orders from checkout enter the queue |
| 26 notifications | `@cross-26-34` | E2E-34-02, 13 | `ORDER_CONFIRMED` commits with the transition; at most one per Order |
| 30 guest tracking | `@cross-30-34` | E2E-38-02 | A guest sees the confirmed Order without the staff name |
| 33 history | `@cross-33-34` | E2E-34-01 | The Customer's history shows "Confirmed" |

## Owned by unit and backend IT

| Behavior | Owner |
| --- | --- |
| Transition table (only `PLACED → CONFIRMED`), version check, event creation, role projections | U1 (backend units) |
| Database race with a barrier, rollback of status, audit and intent together, constraint on status values | I1 backend IT on real PostgreSQL |
| Restart between commit and worker delivery | Plan IT-34-02 restart case (confirm, restart on the same database, one `EMAIL` sent); Ticket 26 ITs cover the generic worker recovery |
| Migration on an empty database and upgrade from the previous schema | Backend migration IT |
| Statement count independent of page size and line count | Backend performance IT |
| Client projections, tab state, confirmation dialog, stale (`409`), uncertain and failure outcomes | Frontend units U-F1–U-F5 (T3) |

## Existing specs affected

- **Edit:** `staffRoles.spec.ts` checks the **Orders** link for Admin and Moderator; `orderHistorySupport.ts` accepts `CONFIRMED`; `notificationStatus.ts` `awaitDeliveryState` has the event-type filter.
- **Rerun unchanged, as focused guards:** `@t33` (`accountOrders.spec.ts`), `@t25` (`checkout.spec.ts`), `notificationFailures.spec.ts` and `staffRoles.spec.ts` (08).

## Sanity

The sanity subset is **E2E-34-01** (the `@smoke` case, Chrome and Edge), **N-34-01** and `npm run probe` against the test API as a liveness guard. It is the post-merge check on `dev`; before the story closes the focused set under Commands runs. `tools/health-probe.ts` reads only liveness and readiness and holds no credentials, so it is run unchanged, not extended.

## Commands

From the worktree's `frontend`, with the 55433 cluster up and `backend/target/medi-wish.jar` built.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'   # only if 18115 or 3115 is busy
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd ..\backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t34-T5"          # loop, one task at a time
npx playwright test --grep "@t34"                              # every case, both browsers
npx playwright test --grep "@cross-(03|08|12|13|25|26|30|33)-34"
npx playwright test --grep "E2E-34-01"                         # sanity
npx vitest run --project unit tests/staffOrdersSupport.test.ts tests/notificationHelpers.test.ts tests/orderHelpers.test.ts
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

N-34-01 and the probe run under `startTestApi`, as the Ticket 26 command does, with `tests/staffOrders.integration.test.ts`.

A task's gate is its `@t34-T<n>` tag plus every earlier gate of this ticket. **Before the story closes** (focused runs only, never a full `npx playwright test`), on Chrome and Edge: `@t34`; `npx playwright test staffRoles.spec.ts`; `--grep "@t33|@t25"`; plus the backend focused tests named by the plan, `npm run verify` (lint, typecheck, units, build; not alongside Playwright) and N-34-01. **After the merge into `dev`:** the Sanity set only.

## Deviations while writing the specs

Recorded 2026-12-08, when the specs were written test-first:

- The queue's Payment cell is checked as `COD` or `Cash on Delivery` (`paymentCellText`): the design shows `COD` and plan §7.2 names the method. The detail's payment disclosure keeps the exact "Cash on Delivery · not collected".
- E2E-08-29 (`staffRoles.spec.ts`) also carries `@cross-08-34`, so the `@cross-08-34` grep includes the **Orders** link check named under Existing specs affected.
- `staffOrdersSupport.ts` adds, beside the helpers named above: `expectStaffError` (bounded envelope with the backend message and echoed request id), `expectStaleAnswer` (`409 STALE_UPDATE`), `storedOrderOf` (exactly one stored Order), `acceptedSnapshot` (Ticket 33's `orderSnapshot` without `status`, for the unchanged-Order checks), `queueHit` (`findInQueue` that must find the Order), `signInFor` (a fresh access token for `awaitDeliveryState`), `captureNames`/`newCaptures` (the capture files written after a baseline), `openStaffDetail` (opens a detail page and checks its answer) and `confirmInPage` (confirms through the page and dialog, returning the answer).
- The SQL-reader unit rows of `staffOrdersSupport.test.ts` and `orderHistorySupport.test.ts` need `TEST_DB_HOST`/`TEST_DB_PORT` set (as in Commands); `psql` itself is mocked.

## Verification

Record each run here with the revision, date, commands and counts per file and browser. Keep environment blocks separate from failures.

**Focused story-close run, 2026-12-08, `c7fcba6` plus the two uncommitted test-helper fixes below.** Native Windows, cluster 55433 (UTF8), jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`, ports 18115/3115 free (no `MEDI_WISH_TEST_PORT_SHIFT`). Playwright and `npm run verify` never ran together.

| Command (from `frontend` unless noted) | Result |
| --- | --- |
| Backend, throwaway `TEST_DB_*` role (dropped afterwards, no `mw_%` schema left): `.\mvnw.cmd -o verify -Dspring-boot.repackage.skip=true -Dtest=StaffOrderRequestsTest,StaffOrderServiceTest,StaffOrderViewsTest,StaffOrderControllerTest,StaffOrderSecurityTest,ChannelRuleTest,OrderMessagesTest,NotificationStatusSecurityTest,OrderHistorySecurityTest,NotificationWorkerTest,SecurityConfigurationTest -Dit.test=StaffOrderIT,StaffOrderAccessIT,OrderConfirmationMigrationIT,StaffOrderPerformanceIT,OrderHistoryIT,OrderMigrationIT,OrderNotification*IT,OrderHistoryAccessIT` | 80 unit and 72 integration tests, 0 failed, `BUILD SUCCESS` |
| `npx playwright test --grep "@t34"` (Chrome and Edge) | First run: 11 passed, 18 failed, 3 skipped (bug 1). After fixes: **29 passed, 3 skipped** (E2E-34-30 both browsers without `MEDI_WISH_DEMO_DIR`; E2E-34-06 Edge, Chrome-only by design) |
| `npx playwright test staffRoles` | 116 passed |
| `npx playwright test --grep "@t33\|@t25\|@t26"` | 51 passed, 3 skipped (E2E-33-30 demo both browsers; E2E-26-01 Edge, by design) |
| `npx playwright test --grep "E2E-14-04\|E2E-16-09"` | 6 passed |
| N-34-01 and `npm run probe` under `startTestApi` | 1 file, 2 passed, 0 skipped; liveness and readiness `up` |
| `npx vitest run --project unit tests/staffOrdersSupport.test.ts tests/notificationStatus.test.ts tests/orderHistorySupport.test.ts`; `npx tsc --noEmit`; `npx eslint tests --max-warnings 0` | 3 files, 96 passed; clean; clean |
| `npm run verify` | Before the fixes: lint, typecheck, 90 unit files / 2,227 tests, build passed. After the fixes: the same, 90 files / 2,227 tests (the new rows sit in an existing test), build passed |

Bugs found (both in the test helper `tests/browser/staffOrdersSupport.ts`; no feature-code change):

1. `queueUi(page).row` filtered table rows with `has: table.getByRole('link', …)`. Playwright resolves a `has` locator inside each row, so it looked for a table within the row and never matched: every `showRow` and cell check failed (E2E-34-01, 03, 05, 10, 12, 14, 15, 20, 21). Now `has: page.getByRole('link', …)`.
2. `expectStaffJson` refused any `Set-Cookie`. Every Bearer-authenticated route (also `/api/user/me/orders`, `/profile`, `/addresses`, checked by a throwaway probe against the jar) answers an expired `XSRF-TOKEN=` when the caller sends that cookie, which an `ApiSession` holds right after its token refresh; E2E-34-03 hit it during a long page walk. Existing API behavior, not Ticket 34's, so the check now tolerates only that empty, expiring `XSRF-TOKEN` and still refuses any other cookie or a token with a value (three new rows in `tests/staffOrdersSupport.test.ts`). Ticket 33's `expectPrivateJson` has the same latent strictness; it did not fail here and is unchanged.

**Rerun at `5c12b01`, 2026-12-08** (after implementation review rounds 2–4: the 128 KiB detail bound `3c081b3`, Confirm order hidden during a **Try again** reload `2b0ef8e`, focus kept after the dialog's queued `close` `5c12b01`; frontend only, so the backend and N-34-01 rows above still apply). Same environment; `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433` and `PSQL` set (a first attempt without them stopped at `testApi.ts` with the explicit-target error: an environment block, not a failure).

| Command (from `frontend`) | Result |
| --- | --- |
| `npx vitest run tests/StaffOrderDetail.test.tsx tests/staffOrders.test.ts`; `npx tsc --noEmit`; eslint | 2 files, 53 passed (the new held-reload row fails without `2b0ef8e`); clean; clean |
| `npx playwright test --grep "@t34"` (Chrome and Edge) | **29 passed, 3 skipped** (same skips as above), including the new heading-focus assertion in E2E-34-21 |
| `npm run verify` | lint, typecheck, 90 unit files / 2,228 tests, build passed |
| In-app browser walk-through (synthetic data on the test API and `next start`, 3115) | Moderator: `/staff` shows **Orders**; Placed tab lists the guest and account Orders oldest first; detail shows lines, Total, closed disclosures; the dialog confirms, "Order confirmed." shows, the chip reads Confirmed and focus stays on the `h1`; History shows Confirmed with the actor; the Confirmed tab lists it; 375 px has no page overflow (the table scrolls in its card). Customer: My orders shows the Order as Confirmed; `/staff/orders` sends a Customer back to `/account` |

**Merged with `dev` (Ticket 30), `915ac92`, 2026-12-08.** Conflicts were in docs, the changelog (027 then 034), `CheckoutApi`, the two migration ITs (row snapshots drop both `guest_credential_version` and `version`), `Alert` (Ticket 30's `urgent` replaces Ticket 34's `role`) and `lib/orders.ts` (the shared detail/tracked projection accepts `CONFIRMED`). Ticket 34 merged second, so it adds `@cross-30-34` (E2E-34-22).

| Command | Result |
| --- | --- |
| Backend, throwaway role (dropped, no `mw_it_%` schema left): `-Dtest=StaffOrder*Test,ChannelRuleTest,OrderMessagesTest,NotificationStatusSecurityTest,SecurityConfigurationTest,GuestOrder*Test -Dit.test=StaffOrderIT,StaffOrderAccessIT,OrderConfirmationMigrationIT,OrderNotification*IT,GuestOrderCredentialMigrationIT,GuestOrderTrackingIT,OrderHistoryIT,OrderMigrationIT` | 83 unit and 72 integration tests, 0 failed |
| `npx playwright test --grep "@t34\|@t30"` (Chrome and Edge) | **59 passed, 5 skipped** (demo cases without `MEDI_WISH_DEMO_DIR`, Chrome-only cases on Edge). A first attempt stopped at API start-up because the IT run's `-Dspring-boot.repackage.skip=true` had left a thin jar; rebuilt with `package` (environment block) |
| `npm run verify` | lint, typecheck, 94 unit files / 2,302 tests, build passed |

**Post-merge sanity on `dev` (2026-12-08, merge `3554184`, jar rebuilt with `mvnw -o -q -DskipTests package`).** `npx playwright test --grep "E2E-34-20"`: 2 passed (Chrome 4.2 s, Edge 2.8 s). With an API started through `startTestApi` (throwaway 55433 schema, `MEDI_WISH_API_URL` set): `npx vitest run --project integration tests/staffOrders.integration.test.ts` 2 passed (ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`. The API was stopped and its role, schema and folders removed.

## Open items for the implementation plan

Settled by plan §4, §7, §8.4 and the 2026-12-08 owner answers: routes, query keys, `415 INVALID_REQUEST` for a non-JSON confirm, size 20, sort, component-state tabs, `409 STALE_UPDATE` for every refused confirm (no `ORDER_STATUS_CONFLICT`, plan D7), the native dialog without a checkbox, one Admin/Moderator projection, a generic detail document title (no Tracking Number), the not-found view for a malformed id, status text only for the Customer, `ORDER_CONFIRMED` as email only, the review copy. Nothing is still open.
