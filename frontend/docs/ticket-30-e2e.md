# Ticket 30 E2E test plan

View one guest Order using its Tracking Number and password, branch `ticket-30-guest-order-tracking` cut from `dev` at `ac826ca` (Tickets 25, 26 and 33 merged, with their Node integration tests). **Status: plan review complete (2026-12-08): 5 rounds with Opus 5.5 reviewers (Fable was rate-limited; the owner chose Opus). Specs, helpers, their unit tests and the Node integration test written test-first on 2026-12-08 (E2E-30-01–04, 10–17, 20, 21, 30; 21 helper units pass); browser and integration runs wait for the feature. Deviations: `expectTrackedOrder` reuses `expectOrderDetail` with a placeholder id instead of `orderIdOf`; `expectSameNotFound` is unchanged; the Node test imports `src/lib/guestTracking.ts` statically (round 1 review), with `ApiClientOptions` as each call's last argument (now in plan 7.5 and A15); `SiteHeader.test.ts` is left to T3; helpers added beyond the plan (`expectTracked`, `expectTrackedView`, `endTracking`, `placeGuestOrderInBrowser`, `userCount` and others). Review fixes (2026-12-08): `trackOrder` waits for an idle **Track**; value, recipient and Tracking Number checks are boolean waits (`expectEmptyValue`, `expectTextHolds`, `expectTrackingHeading`); E2E-30-21 pins the two field-error texts; 01 asserts both document titles and the full empty form after Back; 03 and 14 run `expectTrackedOrder` on their reads; 13 repeats the empty list and prompt checks and reads `?mobile=` with another Order's access held; placement requires an `X-Request-ID`.**

Sources: story `30-guest-tracking.md` (AC1–AC6, U1, I1, R1, required-test rows), sub-tickets T1–T8, `TESTING.md` (invariants 1–3), DECISIONS Q9, Q11, Q15–Q17, Q36, Q37 and "Guest access", ADR-0030, ACCEPTANCE-CASES "Guest identity and recovery" and the idempotency rows, and the design `agent-docs/ui-design/track-order.html` (with `order-detail.html` as reused by Ticket 33). OTP recovery (Ticket 31) is on hold under Ticket 62/63: no OTP case, and the design's **Forgot password?** link is left out.

## Contract source

The implementation plan `30-implementation-plan.md` (ticket-drafts folder) is the contract; on any conflict it wins and this page is updated. Its decisions are D1–D18 and its acceptance cases C1–C18 (8.1). This page was first written before the plan existed; its assumptions A1–A15 below are now reconciled with plan section 10 (round 1 review, 2026-12-08) and keep their ids because the cases cite them. Specs read every route, copy string, code and limit from one module (`guestTrackingSupport.ts`).

Facts the specs pin, from the story, decisions and plan:
- A Tracking Number is a public reference, not authorization. Only the correct Tracking Number and password pair opens that one Order; the result is order-scoped access, never an account session, account history or another Order (AC1, AC3, Q11, ADR-0030).
- Wrong password, unknown Tracking Number, an account Order's Tracking Number and a pair crossed between two Orders sharing a mobile all get one identical generic failure, in the API body and on the page (AC1, ACCEPTANCE-CASES row 1).
- Lookups are rate-limited with a generic message, identical for known and unknown Tracking Numbers (AC1). The limiter is in memory (D9); recovery after the window is owned by U-B2 only, not by IT-3 or the browser.
- The view shows the Order's status, every ordered line and the accepted snapshot (prices, Delivery, Total, recipient), unchanged by later catalog, Discount or contact edits; no OTP or other extra step (AC2, Q15).
- No phone- or email-only lookup, no account creation, no claiming into an account's **My orders** (AC3, Q17).
- Credentials and Order contents never reach URLs, web storage, IndexedDB, Cache Storage, logs or a cacheable response; every answer is `no-store` with `X-Request-ID`. Derived access is checked against the Order's current credential version on every read (AC4). Credential regeneration itself is Ticket 45; `guestOrders.spec.ts` E2E-45-01 covers the old access ending.
- A placement request or idempotency key (`placementId`) alone retrieves no password, no Order details and no other Order (R1, TESTING invariant 1).

## Contract items (reconciled assumptions)

The planned spec code reads these from `guestTrackingSupport.ts` only.

| # | Item | Value | Plan |
| --- | --- | --- | --- |
| A1 | Pages | `/track` (form) and `/track/order` (the tracked Order; no identifier in the path or query). `/track/order` without valid access shows the form **in place** with the A10 notice and keeps the URL; a successful lookup there reloads the Order in place | D15, 7.3 |
| A2 | Entry points | Header link **Track order** → `/track` for every visitor; the guest "Order placed" view gets **no** tracking link (plan 3.3, 7.4); My orders' line "Ordered as a guest? **Track it here**" → `/track`; `/track` shows "Ordered while signed in? **My orders**" → `/account/orders` | 7.2, 7.4 |
| A3 | Routes | `POST /api/guest-orders/lookup` (JSON `{trackingNumber, password}`, CSRF `X-XSRF-TOKEN` from `/api/auth/csrf`) → **`204`, empty body**, one `Set-Cookie`; `GET /api/guest-orders/current` (cookie only, no CSRF) → `200` tracked Order; `DELETE /api/guest-orders/current` (CSRF) → `204` with the cookie cleared (`Max-Age=0`) | D12–D14, 4.1 |
| A4 | Derived access | Cookie `MW_GUEST_ORDER`: HttpOnly, `SameSite=Strict`, `Path=/api/guest-orders`, browser-session (no `Max-Age`/`Expires`), `Secure` off in the harness; a signed (not encrypted) token whose payload holds the Order UUID and version, unreadable by page scripts (HttpOnly), bound to one Order and its credential version; one slot per browser (a new successful lookup replaces it; a failed lookup and a `401` read leave it as it is) | D2, D3, D13 |
| A5 | Tracked Order body | Keys `{trackingNumber, status, paymentMethod, placedAt, lines, summary, delivery}` with Ticket 33's line, summary and delivery keys; no `id` and no `forbiddenOrderKeys` | D11, 4.3 |
| A6 | Input normalization | Both fields stripped and upper-cased; the password's hyphens optional. A character above 0x7F, a bad Tracking Number shape or a password that is not 12 Crockford symbols after canonicalization → `400 INVALID_REQUEST`, not counted | D7, 4.4 |
| A7 | Generic failure | `401 AUTHENTICATION_FAILED` bounded envelope (`code`, `message`, `requestId`), no `Set-Cookie`; page alert "Tracking Number and password don’t match."; Tracking Number field kept, password field cleared | D5, 7.2 |
| A8 | Rate limit | In memory, fixed 10-minute windows. **Every shape-valid attempt counts, successes included**, in two buckets: 5 per (Tracking Number, client address) and 100 per client address (raised to 1000 in the harness, see Fixtures); no global per-Tracking-Number bucket. From the browser's one address the 6th attempt on a Tracking Number (known or unknown) gets `429 TOO_MANY_ATTEMPTS` even with the correct pair. Page alert "Too many tries. Wait 10 minutes and try again.", both fields kept. No table, no SQL aging | D9, D10, 7.2, 8.4 |
| A9 | Credential version | Column `orders.guest_credential_version` (from 1), changeset `027-guest-order-credential-version`; Ticket 45 will increment it | D4, 5 |
| A10 | Missing or revoked access | `GET current` → `401 AUTHENTICATION_REQUIRED`; `/track/order` keeps its URL and shows h1 "Track your order", the info notice "Enter your Tracking Number and password again." and the form, with no Order data | 4.4, 7.3 |
| A11 | Dependency failure | Network error or `5xx` (or `403`, invalid response) on lookup → alert "We couldn’t reach Medi Wish. Try again." with both fields kept; on the Order read → the same alert with **Try again**, which reloads | 7.2, 7.3 |
| A12 | Order view | Ticket 33's details layout (`.line-item`, `.totals`, chip "Placed", closed `details.order-more` "Delivery and history"), h1 = Tracking Number (focused), document title "Order details", then a secondary **Track another order** button that sends `DELETE current` and goes to `/track` only after the `204`; on failure the Order view stays with the A11 alert; no **My orders**, Cancel, refund or progress control | 7.3, 7.6 |
| A13 | Field attributes | Both inputs `autocomplete="off"`, the password `type="password"`; `<form method="post" noValidate>` with nameless inputs, so a submit before hydration puts nothing in the URL | 7.2 |
| A14 | HTML documents | `/track` and `/track/order` answer `Cache-Control: no-store` and server-render no Order data | D17 |
| A15 | Client module | `src/lib/guestTracking.ts`: `lookupGuestOrder(csrfToken, {trackingNumber, password})` → `'opened' \| 'mismatch' \| 'limited' \| 'invalid'` (bounded error otherwise), `loadTrackedOrder()` → `{kind:'found', order} \| {kind:'noAccess'}`, `endTrackedOrder(csrfToken)` | 7.5 |

## Fixtures and helpers

All data is synthetic and created per test, and no case depends on run order or absolute row counts. Each guest Order is placed by its own test, and each limit case uses its own Tracking Numbers. Harness and ports: `testApi.ts` (API `18115`, site `3115`, `accessTokenLifetimeMs` 10 s, `illustrativeDeliveryFee`, `test-api.log`, `MEDI_WISH_TEST_PORT_SHIFT`). Guest Orders store no email, so contact matching uses the recipient mobile. Passwords, Tracking Numbers and Order ids are held in test memory only and never printed (assertion messages name the step; equality is checked as a boolean, as Ticket 33).

**Limiter budget.** The limiter's state lives in the one API process for the whole run, across specs and both browser projects (`workers: 1`, every request from 127.0.0.1). So:
- `testApi.ts` sets `APP_GUEST_ORDERS_LOOKUP_PER_CLIENT: '1000'` in the API environment (plan 8.4); otherwise the default client bucket of 100 could be reached, because both projects' lookups can fall in one 10-minute window.
- At most 5 shape-valid lookups per Tracking Number per test, successes included; a case needing more uses another Order. Each test execution places its own Orders, so these budgets do not double across Chrome and Edge; only the client bucket is shared. Shape-invalid `400`s, CSRF `403`s, other methods and requests aborted before they reach the API are not counted. Each case states its budget.

**Reused, not copied:**
- `placeGuestOrderThroughApi(playwright, lines, recipient)` and `orderIdOf` already exist in `checkoutSupport.ts` (Ticket 33); every API-placed guest Order uses them. Also from `checkoutSupport.ts`: `placeAccountOrderThroughApi`, `seedDiscountedProduct`, `syntheticRecipient`, `fillRecipient`, `checkoutUi` (its `trackingCode`/`passwordCode` read the browser-placed Order's values), `ready`, `openCheckoutByLink`, `placementBodyOf`, `placementResponseWhere`, `expectPlacementResponse`, `storedOrders`, `secretForms`, `tablesContaining`, `trackingNumberPattern`, `guestPasswordPattern`, `checkoutRoutes`, `bindingCookieName`.
- `test`, `actors`, `api` (`cartSupport.ts`, `catalogSupport.ts`); `createCategory`, `updateProduct`, `tabTo` (`catalogSupport.ts`); `seedCartProduct`, `repriceProduct`, `deactivateProduct`, `addFromCard`, `openCart`, `signInWithCart`, `signOutOfAccount`, `horizontalOverflow`, `expectTargets`, `watchStorageWrites`, `waitForHydration` (`cartSupport.ts`); `discountApi(...).end`, `allDiscounts` (`discountSupport.ts`).
- `syntheticCustomer`, `register`, `registerThroughApi`, `signIn` (`support.ts`); `psql`, `checkedTarget`, `tableFingerprints`, `apiLogPath`, `apiUrl`, `frontendUrl` (`testApi.ts`); `ProfileApi`, `syntheticMobile`, `urlScanText`, `encodedForms`, `accentColour`, `expectNoStore` (`profileSupport.ts`).
- `recordPage`, `storedText`, `holdNext`, `loseFirstResponse`, `formatDateTime`, `uuidPattern` (`accountRecoverySupport.ts`); `taka`, `copyPattern`, `completeLogLines`, `hasStatusLog`, `serverHtml` (`storefrontSupport.ts`).
- From `orderHistorySupport.ts`: `orderSnapshot` (Order immutability is always compared on it, never on `orderRowFingerprint`, because the Ticket 26 worker updates outbox rows), `expectSame`, `holdsAny`, `forbiddenOrderKeys`, `detailLineKeys`, `detailSummaryKeys`, `detailDeliveryKeys`, `expectOrderDetail`, `historyApi`, `historyUi`, `openOrdersFromAccount`, `orderHistoryCopy`, `orderHistoryRoutes`.

**Changed:** `checkoutSupport.ts` exports `csrfToken(http)`, extracted from `placeGuestOrderThroughApi` (which then calls it), so `trackingApi` adds no fourth copy of the CSRF fetch; `placeGuestOrderThroughApi` also returns `placedAt` from the placement answer (existing destructuring callers are unaffected). `testApi.ts` adds the limiter variable above. Both mirror pages are updated.

**New, `tests/browser/guestTrackingSupport.ts`** (not a spec), unit-tested by `tests/guestHelpers.test.ts` (SQL and `page` mocked, no database):
- Contract (every A-item in one place): `guestTrackingRoutes` (A1, A3), `guestAccessCookieName` (A4), `trackedOrderKeys` (A5), `lookupAttemptLimit = 5` (A8), `guestTrackingCopy` (A2, A7, A8, A10–A12, the two field-error texts and the "Lost your password?" support line of plan 7.2/7.5). Units: route builders, and that `trackedOrderKeys` holds no `id` and no `forbiddenOrderKeys`.
- `expectTrackedOrder(body, stored: StoredOrder, { placedAt })`: exact keys (A5) and no `id`, then delegates line, summary and delivery checks by calling `expectOrderDetail({ ...body, id: orderIdOf(tn) }, stored, { id: orderIdOf(tn), placedAt })`, so the snapshot comparison is not duplicated. `placedAt` comes from `placeGuestOrderThroughApi` for API-placed Orders and from `expectPlacementResponse` for browser-placed ones. Applied only to `GET current` bodies. Units: a body with `id`, an extra key, a changed line name and a changed total each fail; the stored snapshot passes.
- `expectOpened(response)`: a lookup answer is `204` with an empty body, `no-store`, `X-Request-ID` and exactly one `Set-Cookie` for `guestAccessCookieName`. Units: a `200` with a body, a missing cookie, a missing `no-store`.
- `trackingApi(http)`: over one `APIRequestContext` (its own cookie jar, so one context is one browser session): `lookup(body, { csrf = true })`, `current(query?)`, `end({ csrf = true })`, `raw(method, path, init)`; the token comes from `csrfToken(http)`. Returns raw responses. Units: the CSRF header is sent only when asked, and the body is sent exactly as given (no normalizing, so malformed cases stay malformed).
- `accessCookie(context)`: the `guestAccessCookieName` cookie of a `BrowserContext` (`cookies()`) or an `APIRequestContext` (`cookies()`, Playwright 1.66 and later) with its attributes, or `null`. Units: picks the named cookie only, for both context kinds.
- `trackingUi(page)`: form (heading "Track your order", **Tracking Number**, **Password**, **Track**, the alert, the A10 notice, the **My orders** link), header **Track order** link, and the Order view (Tracking Number heading, date line, chip, lines, totals, disclosure, `getByRole('button', { name: 'Track another order' })`). The Order view locators reuse `detailUi`'s selectors through a shared function, not a copy.
- `trackOrder(page, trackingNumber, password)`: waits for hydration of **Track**, fills both fields, presses **Track**, and returns the lookup response and, when it is a `204`, the `GET current` response that follows (never prints their text).
- `isLookupRequest`, `isCurrentRequest`, `isEndRequest`: `RequestMatch` values for `holdNext` and `loseFirstResponse`. Units: method and path matching; another origin is not matched.
- `unknownTrackingNumber()`: a random value matching `trackingNumberPattern` that `psql` confirms is not in `orders`. Units: format; retries on a collision (SQL mocked).
- `credentialVersion(trackingNumber)` (A9): a SQL reader that checks its Tracking Number with `trackingNumberPattern` and the schema with `checkedTarget` before building SQL.
- `browserStoreText(page)`: `storedText` plus IndexedDB database names, Cache Storage keys, `history.state` and `location.href`, as one string to scan. Units: adds every extra part to `storedText` (page mocked).

**API log reads** (E2E-30-16): as Ticket 33: take the byte offset of `test-api.log` before the step; after the last request, `expect.poll` until `hasStatusLog` finds that response's correlated status line; then scan only `completeLogLines` of the slice.

**Positive control.** Every test also asserts something that holds only once the feature exists: a `204` lookup followed by a `200` read holding the expected Order, the rendered Order view, or a `429` on the attempt after `lookupAttemptLimit`. A `401`, `403`, `404` or a missing element alone never passes. Every refusal step is paired in the same test with an accepted lookup by the right pair.

## Tags

Each present case carries `@t30` and one task tag (`@t30-T5`, `@t30-T6` or `@t30-T7`). The same spec file holds the Ticket 32 cases (`@t32`).

## Browser cases

Ticket 71 merged the browser specs. These are the present cases for this ticket; the Ticket 71 coverage map (`71-coverage-map.md`, ticket-drafts folder) says where each earlier case is proved now.

| Case | Spec | Browsers | Tags (all also `@t30`) | Proves |
| --- | --- | --- | --- | --- |
| E2E-30-01 | [`guestOrderAccess.spec.ts`](tests/browser/guestOrderAccess.spec.ts.md) | Chrome, Edge | `@t30-T5 @smoke @cross-25-30` | a guest opens one of two Orders with its own pair, reloads, goes Back and Forward, and tracks another (AC1, AC2, AC5) |
| E2E-30-11 | `guestOrderAccess.spec.ts` | Chrome | `@t30-T6 @security @cross-25-30 @cross-33-30` | crossed, wrong, unknown and account pairs look the same, and so does the sixth attempt (AC1, AC3) |
| E2E-30-16 | `guestOrderAccess.spec.ts` | Chrome, Edge | `@t30-T6 @security` | the Tracking Number and password stay out of URLs, storage, titles, console, cached documents and the log (AC4) |
| E2E-30-14 | `guestOrderAccess.spec.ts` | Chrome | `@t30-T6 @security` | a second tab replaces the opened Order, and the first tab shows exactly that one after a reload (AC1, AC3) |
| E2E-30-21 | `guestOrderAccess.spec.ts` | Chrome, Edge | `@t30-T7 @a11y @compat` | tracking works by keyboard with labels and focus at 320 and 1280 px (AC6) |

## Owned by unit and backend IT

Not browser cases; ids follow plan 8.1–8.3.

| Behavior | Owner |
| --- | --- |
| Request shape, extra keys, non-ASCII, normalization | U-B1, IT-2 (C4) |
| Pair scope; unknown Tracking Number runs the dummy verify | U-B4, IT-1, V4 (C2, C3) |
| Limiter: 5 per (Tracking Number, address), 100 per client (no global bucket); HTTP `429` envelope, known and unknown alike, another Tracking Number unaffected, per-client limit, concurrency | U-B2, IT-3 (C5, C6) |
| Limiter: per-address separation, IPv6 /64 and IPv4-mapped keys, all-or-nothing, window boundary and recovery, pruning, 100,000 cap and eviction, invalid limits fail start-up | U-B2 only (C5, C6) |
| Token round trip, expiry, tampering, wrong `typ`/`aud` | U-B3; IT-1 for expiry (forged expired token, C9) |
| Cookie/Bearer confusion: access JWT as the cookie | U-B3, IT-2 (C7) |
| Cookie/Bearer confusion: the cookie as a Bearer token | IT-2 (C7) |
| Credential-version guard on every read; simulated regeneration | U-B4, IT-1 (C8) |
| Derived access honoured across an API restart (stateless token) | IT-1 (C10) |
| No account effects, including a closing account | IT-1, IT-2 (C13) |
| No secret value in the API log (`OutputCaptureExtension`) | IT-2 (C14) |
| Routes `permitAll`, CSRF on `POST` and `DELETE`, other methods denied, 16 KiB limit | U-B5 (V3) |
| `text/plain` body `415`, two `MW_GUEST_ORDER` cookies → `401` | U-B6 |
| Changeset `027` on an empty schema and as an upgrade; version 0 refused | IT-4 (C18) |
| Form validation, normalization helpers, alert choice, focus and busy states, in-place reload, end-then-navigate, failed end keeps the view | U-F2, U-F3 (C11, C16) |
| Projection: no `id`, exact keys | U-F1, U-B4 |

**Vitest integration test** the guestTracking Node test (now `tests/guestOrders.integration.test.ts`) (plain Node, real API, the Ticket 33 convention; plan 8.3): it places a guest Order, then through the real client (A15) calls `lookupGuestOrder` (one mismatch → `'mismatch'`, then the pair → `'opened'`), `loadTrackedOrder()` (`found` with that Order) and `endTrackedOrder`, after which `loadTrackedOrder()` gives `noAccess`. A fetch wrapper carries `MW_GUEST_ORDER` and the CSRF cookie by hand (Node keeps no cookie jar). It uses 2 lookups of its own Order, and its timeout is 15 s. As the Ticket 25 and 33 tests (`checkout`, `orders`), the guest placement needs an active Product, made through staff routes by an Admin granted with `grantRole` (operator SQL, `testApi.ts`), so the test is `it.skipIf(!process.env[testSchemaVariable])` and needs `MEDI_WISH_API_URL`, `MEDI_WISH_TEST_SCHEMA` and the `TEST_DB_HOST`/`TEST_DB_PORT`/`PSQL` variables. A skip is recorded as "not run", never as a pass.

## Existing specs affected

Ticket 71 merged or removed the specs this section listed. The present specs that share these flows are `checkout.spec.ts`, `accountOrders.spec.ts`, `guestOrders.spec.ts`, `privacy.spec.ts`, `journey.spec.ts` and `matrix.spec.ts`.

## Commands

From the worktree's `frontend`, with the 55433 cluster up and `backend/target/medi-wish.jar` built. If 18115 or 3115 is in use, do not wait and do not stop the other process; set the shift instead.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd ..\backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t30-T5"          # loop, one task at a time
npx playwright test --grep "@t30"                              # every case, both browsers
npx playwright test --grep "@cross-(25|33)-30"
npx playwright test checkout.spec.ts accountOrders.spec.ts matrix.spec.ts
npx vitest run --project unit tests/guestHelpers.test.ts tests/SiteHeader.test.ts
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

A task's gate is its `@t30-T<n>` tag plus every earlier gate of this ticket. Never run `npm run verify` and Playwright together (both build `.next`). Never run Maven while an API started from the jar is running. Any API started by hand needs `$env:APP_CHECKOUT_DELIVERY_FEE='17.25'`, `$env:APP_GUEST_ORDERS_LOOKUP_PER_CLIENT='1000'` and the capture notification settings `testApi.ts` sets. A hand-started API keeps its limiter state until it stops.

**Before the story closes**, on both browsers, the focused run (this ticket's specs plus the directly affected ones; never the full browser suite, by owner rule):

```powershell
npx playwright test guestOrderAccess.spec.ts checkout.spec.ts accountOrders.spec.ts privacy.spec.ts journey.spec.ts matrix.spec.ts
```

**Once, after the merge into `dev`:** the sanity set only (since 2026-12-08): `npx playwright test --grep "E2E-30-01"` (the `@smoke` case) on Chrome and Edge, then, because the Playwright API stops with its run, start an API by hand from `backend/target/medi-wish.jar` with the environment above against a 55433 test schema, set `MEDI_WISH_API_URL` to it and `MEDI_WISH_TEST_SCHEMA` to that schema, and run `npx vitest run --project integration tests/guestOrders.integration.test.ts` (a skip is "not run") and `npm run probe`; stop that API afterwards.

## Verification

Record each run here with the revision, date, commands and counts per file and browser; keep environment blocks separate from failures.

**Focused closing run (2026-12-08, `9237e07`, port shift 100, cluster 55433).** The "Before the story closes" set on Chrome and Edge: 167 passed, 2 failed, 5 skipped. Both failures were E2E-30-17 step 5, a test bug: the route from `loseFirstResponse` stayed installed, so the retried lookup was also fulfilled and its `Set-Cookie` was not visible to `expectOpened`. Skips are by design: E2E-30-30 and E2E-33-30 need `MEDI_WISH_DEMO_DIR`, and E2E-26-01 runs on Chrome only. Node integration test: 1 passed (ran, not skipped).

**After the E2E-30-17 fix (2026-12-08, `731d3cf` + fix, committed as `bcb08ba`).** `npx playwright test guestTracking --project=chrome --project=msedge`: 28 passed, 2 skipped (the demo); E2E-30-17 passed on both. `npx tsc --noEmit` and eslint on the spec: exit 0.

**Post-merge sanity on `dev` (2026-12-08, merge `5dea51e`, jar rebuilt with `mvnw -o -q -DskipTests package`).** `npx playwright test --grep "E2E-30-20"`: 2 passed (Chrome 2.5 s, Edge 2.7 s). Hand-started API from the merged jar on 127.0.0.1:18300 against a throwaway 55433 schema: the guestTracking Node test (now `tests/guestOrders.integration.test.ts`) 1 passed (ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`, exit 0. The API was stopped and the schema, role and capture folders removed.

**In-app browser walkthrough (2026-12-08, `bcb08ba`).** Synthetic data on a hand-started API and `next start`: wrong password is the generic mismatch; Order view shows the lines and Total with an HttpOnly cookie, nothing in storage or the URL, `no-store` and no `id`; reload keeps it; **Track another order** ends access and focuses the h1; a lower-case Tracking Number works; a crossed pair and an unknown Tracking Number give the same `401`; a failed lookup keeps the current access; My orders lists only the Customer's own Order with the guest prompt; 320 px has no horizontal overflow.

## Review log

**Draft (2026-12-08).** Written before the implementation plan existed, with assumptions A1–A15.

**Round 1 (2026-12-08).** Reconciled with the plan (section 10): lookup `204` and Order checks on `GET current`; in-memory limiter counting every shape-valid attempt, per-case budgets and the harness client limit; `DELETE current` and **Track another order**; in-place `/track/order` form; Order placed and My orders entry points; `orderSnapshot` instead of `orderRowFingerprint`; plan C-ids, owners and the Node test scope; 320 px layout; demo keyed to the plan's steps. The earlier open points are closed by the plan: the per-client limit (D9, 8.4), a failed lookup leaves access unchanged (D5, D13; asserted in 14), one slot per browser (D3), and the read alert copy (7.3 step 4).

**Round 2 (2026-12-08).** Aligned with the revised plan: no tracking link on the guest Order placed view (its absence is asserted in 01 and E2E-25-01); the three limiter buckets; demo keyed to plan steps 1–10 with the lockout on Order C; P-1 and the Node integration test in the sanity set; duplicate-cookie, content-type and token-claim checks in 03; firmer steps in 11, 15, 16, 17 and 21; `placedAt` from `placeGuestOrderThroughApi`; `accountCartA11y` and `homeOffersA11y` added to the focused closing run.

**Round 3 (2026-12-08).** Non-JSON lookup body `415` (03, U-B5, C4); two limiter buckets, no global bucket; window reset, per-address separation and IPv6 /64 owned by U-B2 only; C9 expiry owned by U-B3 and IT-1, C7 confusion by U-B3 and IT-2; a failed **Track another order** keeps the view (A12, 17, C11); the cookie scan in 16 no longer counts the Order UUID (signed, not encrypted); 11 asserts focus only on the first alert; the Node integration test mirrors Ticket 25/33 (`grantRole`, `skipIf` on the schema variable) and the post-merge sanity set starts its own API.

**Round 4 (2026-12-08).** 03 accepts `aud` as a string or one-element array; `matrix.spec.ts` resets the focus starting point before the `/track` walk; 21 drops the two inline prompt links from `expectTargets` and gains the "no tracking link" check on H's browser-placed view (plan 10 row A2); 16 checks HttpOnly and SameSite through `accessCookie` and catches the JS-disabled `POST /track` with `waitForRequest`; 17 step 5 starts with **Track another order**; units and vitest command for the changed `checkoutSupport.ts` helpers; C7 owners (IT-2 both ways, U-B3 access JWT as cookie) and U-B6 for `415` and duplicate cookies.

**Round 5 (2026-12-08, final).** 21 finds the header link by its accessible name (no `aria-label` required; header text is already visually hidden below 860 px); the `matrix.spec.ts` focus reset clicks viewport (1, 1) in the header padding before the logo; 13 owns C12's contact edits (K's profile edit, then a `GET current` re-read of G). Plan review is complete.
