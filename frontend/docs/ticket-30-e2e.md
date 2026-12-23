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
- Credentials and Order contents never reach URLs, web storage, IndexedDB, Cache Storage, logs or a cacheable response; every answer is `no-store` with `X-Request-ID`. Derived access is checked against the Order's current credential version on every read (AC4). Credential regeneration itself is Ticket 45, so a version change is simulated with SQL here.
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

**Changed:** `checkoutSupport.ts` exports `csrfToken(http)`, extracted from `placeGuestOrderThroughApi` (which then calls it), so `trackingApi` adds no fourth copy of the CSRF fetch; `placeGuestOrderThroughApi` also returns `placedAt` from the placement answer (existing destructuring callers are unaffected). `testApi.ts` adds the limiter variable above. Both mirror pages are updated. Units in `tests/checkoutSupport.test.ts`: `csrfToken` returns the token and fails on a non-`200`; `placeGuestOrderThroughApi` returns `placedAt`. If `expectSameNotFound` becomes a call of `expectSameRefusal`, `tests/orderHistorySupport.test.ts` keeps a case where a differing body fails.

**New, `tests/browser/guestTrackingSupport.ts`** (not a spec), unit-tested by `tests/guestTrackingSupport.test.ts` (SQL and `page` mocked, no database):
- Contract (every A-item in one place): `guestTrackingRoutes` (A1, A3), `guestAccessCookieName` (A4), `trackedOrderKeys` (A5), `lookupAttemptLimit = 5` (A8), `guestTrackingCopy` (A2, A7, A8, A10–A12, the two field-error texts and the "Lost your password?" support line of plan 7.2/7.5). Units: route builders, and that `trackedOrderKeys` holds no `id` and no `forbiddenOrderKeys`.
- `expectTrackedOrder(body, stored: StoredOrder, { placedAt })`: exact keys (A5) and no `id`, then delegates line, summary and delivery checks by calling `expectOrderDetail({ ...body, id: orderIdOf(tn) }, stored, { id: orderIdOf(tn), placedAt })`, so the snapshot comparison is not duplicated. `placedAt` comes from `placeGuestOrderThroughApi` for API-placed Orders and from `expectPlacementResponse` for browser-placed ones. Applied only to `GET current` bodies. Units: a body with `id`, an extra key, a changed line name and a changed total each fail; the stored snapshot passes.
- `expectOpened(response)`: a lookup answer is `204` with an empty body, `no-store`, `X-Request-ID` and exactly one `Set-Cookie` for `guestAccessCookieName`. Units: a `200` with a body, a missing cookie, a missing `no-store`.
- `expectSameRefusal(responses, { status, code }, absent)`: every response has the status, the bounded envelope, `no-store`, no `Set-Cookie` for `guestAccessCookieName`, bodies equal apart from `requestId`, and no body holds a value of `absent`. The 404 check of Ticket 33 (`expectSameNotFound`) stays as is; if the two bodies turn out identical in code, `expectSameNotFound` becomes a call of this one in the same change (no duplicate). Units: one differing `message`, a leaked value, a missing `no-store`, a cookie set on a refusal.
- `trackingApi(http)`: over one `APIRequestContext` (its own cookie jar, so one context is one browser session): `lookup(body, { csrf = true })`, `current(query?)`, `end({ csrf = true })`, `raw(method, path, init)`; the token comes from `csrfToken(http)`. Returns raw responses. Units: the CSRF header is sent only when asked, and the body is sent exactly as given (no normalizing, so malformed cases stay malformed).
- `accessCookie(context)`: the `guestAccessCookieName` cookie of a `BrowserContext` (`cookies()`) or an `APIRequestContext` (`storageState()`) with its attributes, or `null`. Units: picks the named cookie only, for both context kinds.
- `trackingUi(page)`: form (heading "Track your order", **Tracking Number**, **Password**, **Track**, the alert, the A10 notice, the **My orders** link), header **Track order** link, and the Order view (Tracking Number heading, date line, chip, lines, totals, disclosure, `getByRole('button', { name: 'Track another order' })`). The Order view locators reuse `detailUi`'s selectors through a shared function, not a copy.
- `trackOrder(page, trackingNumber, password)`: waits for hydration of **Track**, fills both fields, presses **Track**, and returns the lookup response and, when it is a `204`, the `GET current` response that follows (never prints their text).
- `isLookupRequest`, `isCurrentRequest`, `isEndRequest`: `RequestMatch` values for `holdNext` and `loseFirstResponse`. Units: method and path matching; another origin is not matched.
- `unknownTrackingNumber()`: a random value matching `trackingNumberPattern` that `psql` confirms is not in `orders`. Units: format; retries on a collision (SQL mocked).
- SQL readers and writers, each checking its Tracking Number with `trackingNumberPattern` and the schema with `checkedTarget` before building SQL: `credentialVersion(trackingNumber)`, `bumpCredentialVersion(trackingNumber)` (A9), and `rotateGuestCredential(target, donor)`, which copies the donor Order's `$argon2id$` verifier onto the target and increments the target's version in one statement, standing in for Ticket 45 (as IT-1): afterwards the donor's password opens the target and the target's old password does not. Units: SQL text for each, refusal of a non-Tracking-Number argument, refusal of `target === donor`.
- `browserStoreText(page)`: `storedText` plus IndexedDB database names, Cache Storage keys, `history.state` and `location.href`, as one string to scan. Units: adds every extra part to `storedText` (page mocked).

**API log reads** (16, demo 30): as Ticket 33: take the byte offset of `test-api.log` before the step; after the last request, `expect.poll` until `hasStatusLog` finds that response's correlated status line; then scan only `completeLogLines` of the slice.

**Positive control.** Every test also asserts something that holds only once the feature exists: a `204` lookup followed by a `200` read holding the expected Order, the rendered Order view, or a `429` on the attempt after `lookupAttemptLimit`. A `401`, `403`, `404` or a missing element alone never passes. Every refusal step is paired in the same test with an accepted lookup by the right pair.

## Tags

Each test gets `@t30` and exactly one task tag (`@t30-T5`, `@t30-T6`, `@t30-T7`, `@t30-T8`), plus `@smoke` on 20 and `@regression` on the R1 case 10. Also `@security`, `@outage`, `@recovery`, `@a11y`, `@compat` where listed. Cross-story tags: `@cross-02-30` (later registration with the same mobile), `@cross-03-30` (a signed-in session alongside guest access), `@cross-14-30` (Product edits), `@cross-16-30` (Discount end), `@cross-25-30` (guest Orders and `placementId` from checkout), `@cross-33-30` (account history and account Orders).

## Coverage

| AC | Browser cases | Unit / backend IT / Node |
| --- | --- | --- |
| AC1 correct pair only; order-scoped access; rate limit; generic failures | 01, 03, 11, 12, 14 | U-B1–U-B4, IT-1, IT-2, IT-3 |
| AC2 full contents, status, immutable accepted details; no extra step | 01, 02, 03 | U-B4, U-F1, IT-1 |
| AC3 no phone/email lookup, no cross-order access, no account, no claiming | 03, 13, 14 | IT-1, IT-2, U-B3 |
| AC4 no credentials in logs, storage, caches; current credential version | 03, 04, 15, 16 | U-B3, U-B4, IT-1, IT-2, U-F2 |
| AC5 browser and real API | 01, 02, 04, 17, 20, 21; demo 30 | the guestTracking Node test (now `tests/guestOrders.integration.test.ts`) |
| AC6 unit, integration, contract, regression, sanity, non-functional | every case; helper units; existing-spec reruns | plan 8.2, 8.3 |

| Plan case | E2E cases | Delegated (plan owner) |
| --- | --- | --- |
| C1 `204` + cookie, `GET current` `200` with the D11 keys | 01, 02, 03, 20 | |
| C2 shared mobile, crossed pairs | 01, 11 | |
| C3 identical `401` for unknown, account, wrong | 11, 20 | dummy verify: U-B4, V4 |
| C4 `400` shapes and `placementId`, `415` non-JSON, `403` without CSRF | 03, 10 | U-B1, U-B5, U-B6, IT-2 |
| C5 per-Tracking-Number lockout, known and unknown alike, other Tracking Number unaffected | 12 | `429` envelope, known and unknown alike, another Tracking Number unaffected: IT-3; same Tracking Number from another address, IPv6 /64, window reset: U-B2 only |
| C6 per-client limit, concurrency | — | U-B2, IT-3 |
| C7 Order-scoped cookie, no id or Tracking Number with it | 14 | access JWT refused as the cookie: U-B3; confusion both ways: IT-2 |
| C8 revocation and simulated regeneration | 15 | |
| C9 expired or tampered token | — | U-B3, IT-1 (forged expired token) |
| C10 reload, Back, Forward | 01 | API restart: IT-1 |
| C11 **Track another order** → `DELETE`, cookie cleared, `401`, empty `/track`; a failed `DELETE` keeps the view | 01, 03, 16, 17 | failed `DELETE` keeps the view: U-F3 |
| C12 catalog, Discount and contact edits | 02 (catalog, Discount), 13 (contact) | |
| C13 no account effects; later registration; signed-in session alongside | 03, 13 | account closure: IT-1, IT-2 |
| C14 nothing in URLs, storage, caches, log; `no-store` | 03, 16 | log capture: IT-2 |
| C15 R1 placement key | 10 | IT-2 |
| C16 UI states and keyboard flow | 01, 04, 11, 12, 17, 21 | U-F3 |
| C17 320 px and wide; header and My orders links; no link on the guest Order placed view | 01, 13, 21 | U-F4 |
| C18 migration | — | IT-4 |

| Required test (story) | Cases |
| --- | --- |
| U1 | Backend and client units (plan 8.2); helper units above |
| I1 — A/B sharing a phone; correct, mismatched, revoked | 01 (correct and crossed, browser), 11 (API matrix), 15 (revoked by version); expiry (forged expired token): U-B3, IT-1; tampering and wrong `typ`/`aud`: U-B3 (C9) |
| Contract + acceptance, one important failure with reload | 01, 03; 04 (failed lookup and direct `/track/order` with reload) |
| R1 | 10 |
| Sanity/smoke | 20; Node integration test; probe unchanged (holds no credentials) |
| Security/privacy | 03, 10, 11, 12, 13, 14, 15, 16 |
| Concurrency/recovery (reads) | 14 (two tabs), 15, 17; limiter race by U-B2/IT-3, window reset by U-B2 only, restart by IT-1 |
| Migration/data integrity | IT-4; `addressesDatabase.spec.ts` E2E-12-83 rerun |
| Performance/resources | P-1 (backend IT) and the U-B2 memory record (plan 8.3); 20 records the body's duration, not asserted |
| Accessibility/compatibility | 21; Chrome and Edge for every case; `matrix.spec.ts` |
| UAT | 30 |

| Task | Spec | Cases | Count |
| --- | --- | --- | --- |
| T5 integration and contract | `guestTrackingPages.spec.ts`, `guestTrackingApi.spec.ts` | 01, 02, 03, 04 | 4 |
| T6 regression, security, recovery | `guestTrackingRegression.spec.ts`, `guestTrackingSecurity.spec.ts` | 10, 11, 12, 13, 14, 15, 16, 17 | 8 |
| T7 sanity, accessibility, layout | `guestTrackingSmoke.spec.ts`, `guestTrackingA11y.spec.ts` | 20, 21 | 2 |
| T8 demonstration | `guestTrackingDemo.spec.ts` (opt-in) | 30 | 1 |

15 tests per browser, 14 in ordinary runs (the demo is opt-in), so 28 executions on Chrome and Edge. T1–T4 have no browser gate; 03 can first run green at T4. Unused ids (05–09, 18, 19, 22–29) are not reused.

"A successful lookup" below always means: the lookup passes `expectOpened` (A3), and the `GET current` that follows (`isCurrentRequest` in the browser, `trackingApi.current()` at the API) answers `200` and passes `expectTrackedOrder`.

## Browser cases

### T5: integration and contract

#### E2E-30-01 I1: Orders A and B share a mobile; only the right pair opens each
**File:** `guestTrackingPages`. **AC:** AC1, AC2, AC5. **C:** C1, C2, C10, C11, C17. **Tags:** `@t30`, `@t30-T5`, `@cross-25-30`. **Budget:** A 2, B 1.

**Given:** plain-price Products P and Q; mobile M; `recordPage`.

**Steps:**
1. As a guest in the browser, add P from its card, check out with recipient mobile M and place (Order A). Read A's Tracking Number and password from `checkoutUi` into test memory.
2. In a second context, `placeGuestOrderThroughApi` places Order B (Q × 2) with recipient mobile M.
3. From the "Order placed" view follow the header **Track order** link (A2).
4. `trackOrder` with A's Tracking Number and B's password. Then A's pair typed in lower case, the password without hyphens (A6).
5. Reload `/track/order`. Press Back, then Forward.
6. Press **Track another order** and track B with B's pair.

**Assert:**
- Before step 3, the "Order placed" view's `main` has no link to `/track` (`main.getByRole('link', { name: /track/i })` count 0; C17). Step 3 lands on an empty `/track`: no Order data, and no lookup or `GET current` request was sent (placement grants no access, R1).
- Step 4 first shows the generic failure (A7) after a `401`, the URL stays `/track`, the Tracking Number field keeps its value and the password field is empty; nothing of A or B shows. The second lookup is successful and lands on `/track/order` (A1) showing A's Tracking Number as h1, "Placed", "{date time} · Cash on Delivery", exactly A's one line, Delivery = `illustrativeDeliveryFee` and A's Total; the disclosure is closed and, opened, shows A's recipient snapshot.
- Step 5: the reload shows A unchanged after a `200` `GET current`, with no lookup request. Back shows the empty form (password field empty); Forward shows A again.
- Step 6: **Track another order** sends one `DELETE current` answering `204` with the cookie cleared; `accessCookie(context)` is `null` and `/track` shows an empty form. Then B shows exactly its line (Q × 2) and its total; no text of A's line remains in `main`.
- No recorded URL, title or console message holds either Tracking Number or any `secretForms` value. `orderSnapshot([A, B])` is unchanged from placement; both have `customerUsername` null.

#### E2E-30-02 Full contents and the accepted snapshot survive catalog changes
**File:** `guestTrackingPages`. **AC:** AC2. **C:** C1, C12. **Tags:** `@t30`, `@t30-T5`, `@cross-14-30`, `@cross-16-30`, `@cross-25-30`. **Budget:** G 1.

**Given:** a context with `timezoneId: 'America/Los_Angeles'`; discounted Product A (`seedDiscountedProduct`) and Box Product B; a guest Order G of A × 2 and B × 1 (`placeGuestOrderThroughApi`).

**Steps:** as Admin, reprice and rename A, end its Discount (`allDiscounts` entry, as E2E-33-03) and deactivate B. Then track G in the browser and open "Delivery and history".

**Assert:**
- The view matches `storedOrders` for G: original names, line meta "{saleUnit} · 2 × ৳ …", line totals, Delivery, Total; the date line in Asia/Dhaka (`formatDateTime`), not Los Angeles time; chip text "Placed".
- The lookup passes `expectOpened`; the `GET current` body passes `expectTrackedOrder`; `summary.saving` equals the stored `savingTotal` and is above `0.00`.
- `main` holds no button other than the disclosure summary and **Track another order**, and no Cancel, refund, payment, progress-step or "Originally ৳" text (A12).

#### E2E-30-03 API contract, normalization, bounds and read-only lookups
**File:** `guestTrackingApi`. **AC:** AC1, AC2, AC3, AC4. **C:** C1, C4, C11, C13, C14. **Tags:** `@t30`, `@t30-T5`, `@security`. **Budget:** G 2.

**Given:** guest Order G with password W (`placeGuestOrderThroughApi`); `trackingApi` over a fresh request context; `tableFingerprints(['outbox_events'])` and `orderSnapshot([G])` taken before the first lookup.

**Assert:**
- Lookup with G's pair passes `expectOpened`; the cookie has the A4 attributes (HttpOnly, `SameSite=Strict`, path, browser-session: `expires === -1` in `accessCookie`), and its value holds neither the Tracking Number nor any `secretForms(W)` value. Its payload, decoded in test memory only (never printed), has exactly the D2 claim keys, `[aud].flat()` equals `['medi-wish-guest-order']` (D2 does not pin a string or a one-element array; jjwt's `audience().add` writes an array), `sub === orderIdOf(G)` and `exp - iat === 1800`, and no claim holds the Tracking Number, a `secretForms(W)` value or a recipient value. No refresh-token or other session cookie is set.
- `current()` with that cookie answers `200`, `no-store`, `X-Request-ID` and passes `expectTrackedOrder`; then `current()` twice more gives the same body. In a context without the cookie, `401 AUTHENTICATION_REQUIRED` (A10) with the bounded envelope; in another fresh context, a hand-built `Cookie` header carrying `MW_GUEST_ORDER=<G's token>` twice also gets `401 AUTHENTICATION_REQUIRED` (plan 4.4, 6.1; reads are not counted).
- The lower-case Tracking Number with surrounding spaces together with W lower case without hyphens (one lookup) is also successful for G (A6).
- `400 INVALID_REQUEST`, bounded and echoing nothing, no cookie: a missing or empty field; each extra key `mobile`, `email`, `orderId`, `placementId`, `customerUserId`; a non-ASCII character in the Tracking Number, then in the password; a malformed JSON body sent as `application/json`.
- `415 INVALID_REQUEST`, bounded and echoing nothing, no cookie: G's **correct** pair as JSON text sent with `Content-Type: text/plain`, then as `application/x-www-form-urlencoded` (D8: refused before the body is read; a valid pair under another content type is never accepted).
- A body above 16 KiB gets the existing body-limit answer. Without the CSRF header: lookup `403 ACCESS_DENIED`. `GET` on the lookup route with `?trackingNumber=…&password=…`: not `200`, no body data, no cookie. None of the `400`, `415` or `403` answers counts (A8), so G's budget stays at 2.
- End: `end({ csrf: false })` → `403` and `current()` still `200`; `end()` → `204` with the cookie cleared (`Max-Age=0`), `accessCookie` is `null`, and `current()` then answers `401 AUTHENTICATION_REQUIRED`.
- Read-only: `tableFingerprints(['outbox_events'])` (sessions, users and audit tables included, C13) and `orderSnapshot([G])` are unchanged at the end, so Tickets 25 and 33 fingerprints stay valid.

#### E2E-30-04 A failed lookup and a direct Order view, each reloaded
**File:** `guestTrackingPages`. **AC:** AC1, AC4, AC5. **C:** C16. **Tags:** `@t30`, `@t30-T5`. **Budget:** G 2.

**Given:** guest Order G; a fresh context.

**Steps:**
1. Open `/track/order` directly, then reload.
2. On `/track`, look up G with a wrong 12-symbol password; reload.
3. Open `/track/order` directly and look up G with its pair from the in-place form.

**Assert:**
- Step 1: both times, after a `401` `GET current`, the URL stays `/track/order` and shows h1 "Track your order", the A10 notice and the empty form; no Order data at any point.
- Step 2: after the reload the form is empty, no alert shows, and `browserStoreText` holds no form value.
- Step 3: the lookup is successful, the Order renders on `/track/order` with the URL unchanged and no navigation to `/track` (A1). The session-only cookie attribute is asserted in 03.

### T6: regression, security and recovery

#### E2E-30-10 R1: a placement key alone retrieves nothing
**File:** `guestTrackingRegression`. **AC:** AC1, AC3, AC4. **C:** C4, C15. **Tags:** `@t30`, `@t30-T6`, `@regression`, `@security`, `@cross-25-30`. **Budget:** G 2.

**Given:** a guest Order G placed in the browser, with its `placementId` read from the recorded placement request (`placementBodyOf`), the placement response's `X-Request-ID` and its binding cookie value; guest Order H by API.

**Steps and assert:**
1. Lookup bodies `{trackingNumber: G, placementId}` and `{placementId}`: `400 INVALID_REQUEST`, no cookie, no G value.
2. Lookup with G's Tracking Number and, as the password, the `placementId`, the binding cookie value and the placement `X-Request-ID`: each `400 INVALID_REQUEST` (not 12 symbols, A6) with the bounded envelope, nothing echoed and no cookie. Then with H's password: the generic `401` (A7) through `expectSameRefusal`, holding no G or H value.
3. Replay G's placement with the same binding cookie, CSRF and body (Ticket 25 replay; its body shape stays with E2E-25-08): it sets no `guestAccessCookieName` cookie, and `current()` in that context then answers `401`.
4. Positive control: G's real pair is successful and `current()` reads G only; no response of the test holds H's Tracking Number apart from H's own placement. (Bearer and cookie confusion, C7, is owned by IT-2 both ways, and by U-B3 for an access JWT as the cookie.)
5. `tablesContaining` over `secretForms` of G's and H's passwords is empty; its positive control finds G's Tracking Number in `orders`.

#### E2E-30-11 Enumeration: every wrong pair is one identical refusal
**File:** `guestTrackingSecurity`. **AC:** AC1, AC3. **C:** C2, C3, C16. **Tags:** `@t30`, `@t30-T6`, `@security`, `@cross-25-30`, `@cross-33-30`. **Budget:** A 5 (the control is attempt 5; no retry or extra A lookup is allowed), B 3, U 2, C 2.

**Given:** guest Orders A and B with recipient mobile M; Customer K's account Order C; `unknownTrackingNumber()` U.

**Steps:** at the API, look up (A, B's password), (B, A's password), (A, wrong 12-symbol password), (U, A's password), (C, A's password). In the browser, submit the same five pairs on `/track`. Then A's and B's correct pairs at the API.

**Assert:**
- The five API answers pass `expectSameRefusal` (A7) with none of A's, B's or C's values.
- The browser shows the same alert text (`role="alert"`) after each of the five submissions, the URL stays `/track`, and no lookup sets a cookie (`accessCookie` stays `null`). After the first submission the alert has focus (7.2 `focusOnShow`); whether a resubmit remounts it is not specified, so later focus is not asserted.
- Positive control: A's and B's correct pairs are then successful with their own Order.
- Response timing is recorded for the known and unknown rows in the evidence, not asserted (equalization is U-B4 and V4).

#### E2E-30-12 Rate limit and generic message
**File:** `guestTrackingSecurity`. **AC:** AC1. **C:** C5, C16. **Tags:** `@t30`, `@t30-T6`, `@security`. **Budget:** A 6 and U 6 (both reach the limit on purpose), B 1.

**Given:** guest Orders A and B; `unknownTrackingNumber()` U.

**Steps:**
1. In the browser, `lookupAttemptLimit` wrong 12-symbol passwords for A; then A's correct pair.
2. At the API, `lookupAttemptLimit` wrong lookups for U; then one more.
3. B's correct pair.

**Assert:**
- Each of the first `lookupAttemptLimit` failures shows the A7 alert after a `401`. The correct pair then answers `429 TOO_MANY_ATTEMPTS` and the page shows the A8 alert, not the Order and not the A7 text; both fields keep their values; no cookie is set.
- Step 2's last answer is a `429` whose body equals step 1's `429` apart from `requestId` (no existence signal for U).
- Step 3: B is successful (the limit is per Tracking Number, A8).
- `tablesContaining(secretForms(wrong passwords))` is empty. Recovery after the window and the window boundary are owned by U-B2 only.

#### E2E-30-13 No contact lookup, no account and no claiming into My orders
**File:** `guestTrackingSecurity`. **AC:** AC2, AC3. **C:** C12, C13, C17. **Tags:** `@t30`, `@t30-T6`, `@security`, `@cross-02-30`, `@cross-03-30`, `@cross-33-30`. **Budget:** G 2 (the step 3 re-read is a `GET current`, not a lookup).

**Given:** guest Order G with recipient mobile M; `users` row count before the test.

**Steps:**
1. Signed out, track G in the browser.
2. Register Customer K with mobile M (`register`), stay signed in, and track G again in the same browser.
3. K opens **My orders** from `/account`, then follows its "Ordered as a guest? **Track it here**" line (A2); from `/track`, K follows "Ordered while signed in? **My orders**". Then K changes their profile name and mobile (`ProfileApi.save`) and the browser reloads `/track/order` (G's access is still held; no lookup).
4. Through the API: lookups with only `mobile`, only `email`, and `trackingNumber` + `mobile`; `GET current?mobile=M`.

**Assert:**
- `/track` has exactly two inputs (Tracking Number, Password) and no mobile or email field.
- Step 1 adds no `users` row and no session cookie; the header still shows **Sign in**.
- Step 2 shows G; K's header and session stay as they were (a `200` profile read after it).
- Step 3: "No orders yet" after a `200` with `totalItems: 0` on both visits, with the "Ordered as a guest?" line shown; the line leads to an empty `/track` that opens no Order. G's Tracking Number appears in no history response. `storedOrders({ trackingNumbers: [G] })[0].customerUsername` is null; `orderSnapshot([G])` is unchanged. After K's contact edit, the reloaded view and its `GET current` body (`expectTrackedOrder`) still show G's original recipient snapshot (C12).
- Step 4: lookups `400 INVALID_REQUEST`; the `GET` answers like a plain `GET current` of that context (the query is ignored or refused), never another Order.
- The `users` count grew by exactly one (K's registration).

#### E2E-30-14 One Order's access never opens another
**File:** `guestTrackingSecurity`. **AC:** AC1, AC3. **C:** C7. **Tags:** `@t30`, `@t30-T6`, `@security`. **Budget:** A 2, B 2.

**Given:** guest Orders A and B.

**Steps:**
1. With A's access in a request context: `current()`, `current('?trackingNumber=<B>')`, the lookup route with B's Tracking Number and A's password, then `current()` again.
2. In one browser context: tab 1 tracks A; tab 2 tracks B; tab 1 reloads.

**Assert:**
- Step 1: `current()` is A; the query form never returns B; the crossed lookup is the generic `401` and returns no A or B data; afterwards `accessCookie` is unchanged and `current()` still reads A (a failed lookup does not end access, A4).
- Step 2: before the reload tab 1 shows A; after it, tab 1 shows exactly one complete Order: B under the one-slot rule (A4), with B's Tracking Number, lines and total together and no A text.

#### E2E-30-15 The current credential version controls derived access
**File:** `guestTrackingRegression`. **AC:** AC4. **C:** C8. **Tags:** `@t30`, `@t30-T6`, `@security`, `@recovery`. **Budget:** A 4, B 1, C 1.

**Given:** guest Orders A, B and donor C, each with its password; A tracked in page 1 and C tracked in page 2 (separate contexts).

**Steps:**
1. `bumpCredentialVersion(A)` (simulates a revocation; the verifier is unchanged). Reload page 1.
2. On page 1, look up A again with A's password from the in-place form.
3. `rotateGuestCredential(A, C)` (simulates Ticket 45 regeneration). Reload page 1; look up A with A's old password; then with C's password.

**Assert:**
- Step 1: after a `401` `GET current`, page 1 stays on `/track/order` with the A10 notice and the form, no A data; `credentialVersion(A)` rose by one; `accessCookie` of page 1's context is still present with an unchanged value (a `401` read does not clear it, D13).
- Step 2 is successful and shows A in place, URL unchanged (the password still matches; the new access carries the new version).
- Step 3: the reload again shows the A10 notice in place; A's old password gets the generic `401`; C's password on A's Tracking Number is successful and shows A, not C.
- Throughout, page 2 still reads C after a reload, B's pair is still successful, and `orderSnapshot([B, C])` and their versions are unchanged (a reset affects only the selected Order, TESTING invariant 3).

#### E2E-30-16 Credentials and Order data stay out of URLs, storage, caches and logs
**File:** `guestTrackingRegression`. **AC:** AC4. **C:** C11, C14. **Tags:** `@t30`, `@t30-T6`, `@security`. **Budget:** G 2.

**Given:** the byte offset of `test-api.log`; `recordPage` and `watchStorageWrites` before the first navigation; guest Order G (password W) with two lines, and its id `orderIdOf(G)`.

**Steps:** a wrong lookup, then G's pair; open the disclosure; reload; Back and Forward; press **Track another order**; open `/track/order`. Then a second, fresh context opens `/track/order`. Then a JavaScript-disabled context fills `/track` with G's pair and submits.

**Assert:**
- No recorded URL (`urlScanText`), document title, console message, `history.state` or `browserStoreText` sample (taken on the form, on the Order view, after Back and at the end) holds G's Tracking Number, its Order id, any `secretForms(W)` or `encodedForms` value, the recipient's name, mobile or address, or a product name. `watchStorageWrites` saw no write holding them. On the browser context, `accessCookie(page.context())` has `httpOnly === true` and `sameSite === 'Strict'` (`document.cookie` lacking it is only an extra, since its path is `/api/guest-orders`), and its value holds neither G's Tracking Number, any `secretForms(W)` value nor a recipient value; its payload carries the Order UUID by design (D2, plan 4.6), so the Order id is not scanned there (see 03). The `GET current` body holds no Order id (A5).
- **Track another order** sends `DELETE current` (`204`, cookie cleared, `accessCookie` `null`); the following `/track/order` shows the A10 notice.
- The lookup, `GET current`, `DELETE current` and both HTML documents send `Cache-Control: no-store` (A14). `serverHtml('/track/order')` and the fresh context show no G data (no shared cache).
- The JavaScript-disabled submit (`recordPage` does not see site-origin requests, so it is caught with `page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/track')`): its `url()` has no query and its `postData()` is empty or holds neither G's Tracking Number nor any `secretForms(W)` value (nameless inputs, A13); the page lands on no URL with a query, and no request from that page reaches `apiUrl`.
- API log: poll for the correlated status line of the last lookup, then scan only complete lines after the offset: the slice holds that line (positive control) and none of G's Tracking Number, its Order id, `secretForms(W)`, the cookie value, the recipient values or the product names.
- `tablesContaining(secretForms(W))` is empty (only the verifier is stored).

#### E2E-30-17 Dependency failure, retry and double submit
**File:** `guestTrackingRegression`. **AC:** AC1, AC5. **C:** C16. **Tags:** `@t30`, `@t30-T6`, `@outage`, `@recovery`. **Budget:** G 4 (the request failed in step 1 never reaches the API).

**Given:** guest Order G.

**Steps:**
1. Arm `holdNext(page, isLookupRequest)`, submit G's pair, release with `fail`. Press **Track** again.
2. On the Order view, arm `holdNext(page, isCurrentRequest)`, reload, release with `fail`; press **Try again**.
3. On the Order view, arm `holdNext(page, isEndRequest)`, press **Track another order**, release with `fail`; reload; press **Track another order** again.
4. Back on `/track`, double-click **Track** with G's pair.
5. Press **Track another order** (`204`) to reach the empty `/track`. Arm `loseFirstResponse(page, isLookupRequest)`; submit G's pair; then press **Track** again on the still-filled form.

**Assert:**
- Step 1: while held, **Track** is disabled with `aria-busy` and shows "Checking…". After the failure the A11 alert shows, not the A7 text, both fields still filled; the second press shows G.
- Step 2: while held, "Loading your order…" shows with `role="status"`. After the failure the read alert shows with **Try again**, not the form and not "Order not found"; **Try again** shows G.
- Step 3: after the failure the URL is still `/track/order`, G's view stays and the A11 alert shows; `accessCookie(context)` is unchanged and the reload still shows G (no lookup). The second press sends `DELETE current` answering `204` and lands on an empty `/track`.
- Step 4 sends exactly one lookup request (**Track** disabled while it runs).
- Step 5: the server answered `204` to the lost request and the page shows the A11 alert. `route.fetch()` shares the context's cookie jar, so the lost `Set-Cookie` may already be stored: record `accessCookie(context) !== null` as evidence, without a reload. Then remove the routes (`page.unrouteAll`), so the retry reaches the API directly and its own `Set-Cookie` is visible (a fulfilled response hides it). Both fields are still filled (A11); the second press of **Track** shows G.
- Lookups write nothing to the Order: `orderSnapshot([G])` is unchanged.

### T7: sanity, accessibility and layout

#### E2E-30-20 Smoke
**File:** `guestTrackingSmoke`. **AC:** AC2, AC6. **C:** C1, C3. **Tags:** `@t30`, `@t30-T7`, `@smoke`. **Budget:** G 2.

**Steps:** one API-placed guest Order G; open `/`, follow the header **Track order**; track G. Then, through the API, a lookup with G's Tracking Number and a wrong 12-symbol password.

**Assert:** the lookup is successful and the Order view shows G's Tracking Number, its line and Total. The API call answers the generic `401` (A7) with `no-store` and `X-Request-ID`. The body's duration is recorded in the evidence, not asserted. This is the post-merge sanity case for Ticket 30.

#### E2E-30-21 Keyboard, focus, labels and the 320 px and 1280 px layouts
**File:** `guestTrackingA11y`. **AC:** AC6. **C:** C16, C17. **Tags:** `@t30`, `@t30-T7`, `@a11y`, `@compat`. **Budget:** G 2, H 6.

**Given:** guest Order G with two lines (API); guest Order H (browser checkout at 320 px); Customer K's empty My orders for the link check.

**Steps:** keyboard only at 320 px: from `/` Tab to the header **Track order** and press Enter; Tab through the fields; press Enter on an empty form; enter G's Tracking Number with a wrong 12-symbol password and press Enter; enter G's pair and press Enter; on the Order view Tab to "Delivery and history" and press Enter, then to **Track another order**. For the A8 state, spend H's first 5 attempts through `trackingApi` (same client address and bucket), then make only the 6th from the keyboard. After **Track another order**, open `/track/order` for the A10 state. Each state (form, A7, A8, A10 in place, Order view) is measured at 320 px and at 1280 px by `setViewportSize` while it is shown, with no new lookup.

**Assert:**
- Each input has a visible label; the password input is `type="password"`; both have `autocomplete="off"` (A13).
- The `/track` h1 is focused on arrival. The empty submit sends no request, marks the fields with linked errors (A7's alert is not used for blank input) and focuses the Tracking Number field. The A7 and A8 alerts are `role="alert"`; the Order view's h1 receives focus on arrival.
- `/track` shows the "Lost your password?" support line and no "Forgot password?" link (plan 7.6).
- Status is the text "Placed", not colour alone. The disclosure opens from the keyboard.
- `expectTargets` at both widths on exactly: the header **Track order** link, **Track**, the "Delivery and history" `summary` and the **Track another order** button. The header link is found as `getByRole('link', { name: guestTrackingCopy.headerLink, exact: true })` at both widths: visible, `href` `/track`, 44 px target. Its accessible name may come from visually hidden `.label-text` (the existing rule below 860 px), so no `aria-label` is required (V7 only needs the name kept). The two inline prompt links (`/track`'s **My orders** and My orders' **Track it here**) are not sized by the design or plan 7.5 (WCAG 2.5.8 inline exception); they are only checked as keyboard-reachable, with the amber ring and the right `href`. The focus ring is amber (`accentColour`).
- H is placed through browser checkout at 320 px; its "Order placed" view's `main` has no tracking link (`main.getByRole('link', { name: /track/i })` count 0; plan 10 row A2, C17), costing no lookup.
- `horizontalOverflow` is 0 for the form, the A7, A8 and A10 in-place states, and the Order view with the disclosure open, at both widths; the Tracking Number shows on one line at 320 px. The header with the new link has no overflow at 320 px.

### T8: demonstration

#### E2E-30-30 Demonstration
**File:** `guestTrackingDemo`. **Tags:** `@t30`, `@t30-T8`. Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository, as `accountOrdersDemo.spec.ts`.

It runs the plan's section 1 demo steps 1–10 one by one, in the browser and at the API, with synthetic values, and writes one PASS line per plan step. Each Order gets at most 5 lookups; the lockout uses its own Order C as the last API step:
1. Orders A (browser checkout) and B (API) placed with one mobile; the guest Order placed view has no tracking link.
2. Header **Track order**; A's Tracking Number with B's password: the A7 alert, Tracking Number kept, password cleared.
3. A's pair opens A with its line, Delivery and Total; the disclosure opens.
4. Reload keeps A; **Track another order** (`DELETE` `204`) then B's pair shows only B.
5. Admin renames and reprices P; reload of A is unchanged.
6. API: unknown, account-Order and wrong-password lookups give three identical `401`s with no `Set-Cookie`; without CSRF `403`.
7. Version bump on A; reload shows the A10 notice in place; A's pair opens A again.
8. Customer K registered with the same mobile: My orders empty, with "Ordered as a guest? Track it here".
9. Guest Order C placed; six lookups for C at the API: the 6th is `429` even with the right pair (no recovery step; recovery is U-B2 only).
10. URL, Local Storage, Session Storage, IndexedDB and Cache Storage hold no Tracking Number or password; API answers `no-store`; `MW_GUEST_ORDER` is HttpOnly, `SameSite=Strict`, no expiry; the API log read as in 16 holds no Tracking Number, password, cookie value or Order id.

It writes `steps.txt` per browser project with the revision and the ten PASS lines in fixed phrases, holding no Tracking Number, password, mobile, address or Order id.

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

Never delete coverage; record each change on the spec's mirror page.

- **Edit:**
  - `testApi.ts` adds `APP_GUEST_ORDERS_LOOKUP_PER_CLIENT: '1000'` (mirror `docs/tests/browser/testApi.ts.md`); `checkoutSupport.ts` exports `csrfToken(http)` (mirror updated).
  - `matrix.spec.ts` adds `/track` (empty form) to its four-width layout and Tab walk. Because `/track` focuses its h1 on mount (plan 7.2), the walk on `/track` first resets the sequential focus starting point (scroll to the top and click viewport (1, 1), the non-focusable `.site-header` padding before the logo, then check that `document.activeElement` is `body`; `blur()` alone does not move it in Chromium) and then runs unchanged; its first `Tab` must land on the logo.
  - `checkoutPages.spec.ts` E2E-25-01: the guest view has no tracking link (guard for plan 3.3), still no My orders link.
  - `accountOrdersPages.spec.ts`: the empty state and the list show "Ordered as a guest? Track it here".
  - `tests/SiteHeader.test.ts` reads the first `nav a` as the account link and says the cart link is the only link while the session restores; the header **Track order** link (A2) changes both, so T3 updates those units (not a browser spec).
- **Guards, rerun unchanged:** `checkoutPages.spec.ts` (its `orderRowFingerprint` checks stay valid because lookups write no `orders`, `order_lines` or `outbox_events` row), `checkoutRegression.spec.ts` (E2E-25-10 secret scans, E2E-25-08 replay body), `checkoutRecovery.spec.ts`, `checkoutSmoke.spec.ts`, `checkoutA11y.spec.ts` (the confirmation is unchanged), `accountOrders*.spec.ts` (E2E-33-01 and 10: guest Orders never in history; their `orderSnapshot` excludes the new version column), `orderNotificationsApi.spec.ts`, `privacy.spec.ts`, `journey.spec.ts`, `storefrontA11y.spec.ts`, `searchA11y.spec.ts`, `accountCartA11y.spec.ts` (320 px fit) and `homeOffersA11y.spec.ts` (Tab walk from the page top) (header Tab order and layout with the new link), `cartA11y.spec.ts`. Changeset `027` changes the schema, so `addressesDatabase.spec.ts` E2E-12-83 is rerun.

## Commands

From the worktree's `frontend`, with the 55433 cluster up and `backend/target/medi-wish.jar` built. If 18115 or 3115 is in use, do not wait and do not stop the other process; set the shift instead.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd ..\backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t30-T5"          # loop, one task at a time
npx playwright test --grep "@t30"                              # every case, both browsers (30 skips without the demo folder)
npx playwright test --grep "@cross-(02|03|14|16|25|33)-30"
npx playwright test checkoutPages checkoutA11y checkoutRegression accountOrders matrix
npx vitest run --project unit tests/guestTrackingSupport.test.ts tests/SiteHeader.test.ts tests/checkoutSupport.test.ts  # + tests/orderHistorySupport.test.ts when touched
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

A task's gate is its `@t30-T<n>` tag plus every earlier gate of this ticket. Never run `npm run verify` and Playwright together (both build `.next`). Never run Maven while an API started from the jar is running. Any API started by hand needs `$env:APP_CHECKOUT_DELIVERY_FEE='17.25'`, `$env:APP_GUEST_ORDERS_LOOKUP_PER_CLIENT='1000'` and the capture notification settings `testApi.ts` sets. A hand-started API keeps its limiter state until it stops.

**Before the story closes**, on both browsers, the focused run (this ticket's specs plus the directly affected ones; never the full browser suite, by owner rule):

```powershell
npx playwright test guestTracking checkout accountOrders orderNotificationsApi privacy journey matrix storefrontA11y searchA11y cartA11y accountCartA11y homeOffersA11y addressesDatabase
```

**Once, after the merge into `dev`:** the sanity set only (since 2026-12-08): `npx playwright test --grep "E2E-30-20"` on Chrome and Edge, then, because the Playwright API stops with its run, start an API by hand from `backend/target/medi-wish.jar` with the environment above against a 55433 test schema, set `MEDI_WISH_API_URL` to it and `MEDI_WISH_TEST_SCHEMA` to that schema, and run `npx vitest run --project integration tests/guestOrders.integration.test.ts` (a skip is "not run") and `npm run probe`; stop that API afterwards.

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
