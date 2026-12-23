# Ticket 33 E2E test plan

View signed-in Order history and Order details, branch `ticket-33-account-order-history` cut from `dev` at `ed1deb7` (Ticket 25 COD checkout and its Node integration test merged). **Status: review complete (5 rounds, 2026-12-06); specs, helpers, helper unit tests and the Node integration test written test-first (2026-12-07), expected red until the feature exists.**

Sources: story `33-account-history.md` (AC1–AC6, U1, I1, R1), sub-tickets T1–T8, `TESTING.md`, the owner decisions OQ1–OQ3 (2026-12-06) and the implementation plan below.

## Contract source

The implementation plan `33-implementation-plan.md` (ticket-drafts folder) is the contract; on any conflict it wins and this page is updated. Sections used: 1 (demo steps), 3.1 (D1–D16; D1–D8 and D13–D16 here), 4.1–4.6 (routes, list and detail bodies, errors, privacy), 7.1–7.6 (pages, copy keys, pager focus through `src/shell/usePagerFocus.ts`, design deviations), 8.1 (acceptance cases C1–C14) and 8.4. Owner decisions: a `CLOSURE_REQUESTED` account sees its whole history read-only (OQ1); no `actions` field and no action control (OQ2); a status chip only, no progress tracker (OQ3).

Facts the specs pin, from those sections:
- API `GET /api/user/me/orders?page={n}` (0-based, fixed size 20, `placed_at DESC, id DESC`; any other query key, a repeated or malformed `page` → `400 INVALID_REQUEST`; past the end → `200` with `items: []`) and `GET /api/user/me/orders/{orderId}` (the Order UUID). Another User's Order, a guest Order, an unknown UUID and a malformed id → one identical `404 NOT_FOUND`. Every answer `no-store` with `X-Request-ID`.
- List keys `{items, page, size, totalItems}`; item keys `{id, trackingNumber, status, placedAt, total}`. Detail keys `{id, trackingNumber, status, paymentMethod, placedAt, lines, summary, delivery}`; line keys `{name, saleUnit, quantity, unitPrice, lineTotal}`; `summary {items, saving, deliveryFee, total}`; `delivery {recipientName, mobile, addressLine, city}`.
- Pages `/account/orders` and `/account/orders/{uuid}` (title "Order details", never the Tracking Number). The page number is component state: **Previous**/**Next** buttons, "Page {page} of {pages}", pager only above 20 Orders, page 1 after a reload or Back. Copy: "My orders", "No orders yet", **Start shopping**, chip "Placed", "{date time} · Cash on Delivery", line meta "{saleUnit} · {quantity} × {unitPrice}", Delivery, Total, a closed `<details>` "Delivery and history", not-found "Order not found" / "We couldn't find this order." with a **My orders** link, load failure alert with **Try again** beside it. `/account` and the account "Order placed" views gain a secondary **My orders** link to the list. No side navigation, no saving row, no action control.

## Fixtures and helpers

All data is synthetic and created per test. No case depends on run order or on absolute row counts, because one schema is shared by the whole run (`workers: 1`). Harness and ports: `testApi.ts` (API `18115`, site `3115`, `accessTokenLifetimeMs` 10 s, `test-api.log`, `MEDI_WISH_TEST_PORT_SHIFT`). Guest Orders store no email, so every guest-side contact match uses the recipient mobile.

**Reused, not copied:**
- `test`, `actors`, `api`, `updateProduct`, `tabTo` (`catalogSupport.ts`, extended by `cartSupport.ts`); `createCategory`, `seedCartProduct`, `repriceProduct`, `deactivateProduct`, `signInWithCart`, `signOutOfAccount`, `horizontalOverflow`, `expectTargets`, `addFromCard`, `openCart`, `cartApi` (`cartSupport.ts`); `discountApi(...).end` and `allDiscounts` (`discountSupport.ts`; `end` takes the `Discount` object, so a spec finds it with `allDiscounts(admin, 'ACTIVE').find((d) => d.id === discountId)`); `ApiSession` (`apiSession.ts`).
- `syntheticCustomer`, `register`, `registerThroughApi`, `signIn` (`support.ts`); `grantRole`, `apiLogPath`, `tableFingerprints`, `accessTokenLifetimeMs`, `psql` (`testApi.ts`); `ProfileApi` (`.save` changes a contact), `syntheticMobile`, `setAccountState`, `expectError`, `urlScanText`, `encodedForms`, `accentColour` (`profileSupport.ts`); `AddressApi`, `syntheticAddress`, `addressEdit` (`addressSupport.ts`).
- `placeAccountOrderThroughApi`, `seedDiscountedProduct`, `syntheticRecipient`, `fillRecipient`, `checkoutUi` (its `myOrders` locator `/My orders/i`), `ready`, `openCheckoutByLink`, `placementResponseWhere`, `expectPlacementResponse`, `expectCheckoutError`, `loseCheckoutAnswer`, `isPlacementRequest`, `storedOrders`, `trackingNumberPattern`, `checkoutRoutes` (`checkoutSupport.ts`); `illustrativeDeliveryFee` (`testApi.ts`).
- `recordPage`, `storedText`, `holdNext` (matchers are `RequestMatch = (url, method) => boolean`) and `formatDateTime` (re-exported; `formatDate` is not) from `accountRecoverySupport.ts`; `taka`, `copyPattern`, `watchForInjection`, `completeLogLines`, `hasStatusLog` (`storefrontSupport.ts`).

**New, in `tests/browser/checkoutSupport.ts`** (unit rows added to `tests/checkoutSupport.test.ts`):
- `placeGuestOrderThroughApi(playwright, lines, recipient)`: its own request context, CSRF token, `cartApi.quote` for `expectedTotal`, `POST` guest binding then guest placement, checked with `expectPlacementResponse(response, { status: 201, guest: true })`, context disposed. Returns `{ trackingNumber, password }`; the password stays in test memory and is never printed.
- `orderIdOf(trackingNumber)`: the Order UUID by `psql` (Tracking Number checked against `trackingNumberPattern` first). The only way to name a guest Order's id; another Customer's id is taken from that Customer's own list.

**New, `tests/browser/orderHistorySupport.ts`** (not a spec), unit-tested by `tests/orderHistorySupport.test.ts`:
- Contract: `orderHistoryRoutes`, `historyPageSize = 20`, `orderHistoryCopy` (the plan's `orders` strings), the key lists `historyPageKeys`, `historyItemKeys`, `orderDetailKeys`, `detailLineKeys`, `detailSummaryKeys`, `detailDeliveryKeys`, and `forbiddenOrderKeys` (`actions`, `genericName`, `unitSaving`, `placementId`, `requestFingerprint`, `guestBindingHash`, `customerUserId`, `pricedOn`, `itemType`, `itemId`, `mrp`, `sellingPrice`, `username`, `outbox`). `expectHistoryPage(body, { page })` checks exact keys, `size: 20`, `items.length ≤ 20`, money strings and the order: `Date.parse(placedAt)` non-increasing, and `id` descending only where the raw `placedAt` strings are equal (`Instant.toString` prints 0, 3 or 6 fraction digits; unit rows `…30Z` vs `…30.123Z`). `expectOrderDetail(body, stored: StoredOrder, { id, placedAt })` checks the detail against the database snapshot; `StoredOrder` holds neither the Order id nor `placed_at`, so both come from the list item or the placement answer. Both pure.
- `orderSnapshot(trackingNumbers)`: `storedOrders` without `outbox`. Ticket 26 processes outbox rows, so Order immutability is compared on this, never on `orderRowFingerprint`.
- API: `historyApi(auth: ProfileApi)` over the given client's headers (as `rawAccountPlacement` takes `auth`; a contact change revokes other sessions, so a spec passes the `ProfileApi` that saved instead of building a second one) with `list(query?)`, `detail(orderId)` and `raw(pathAndQuery, headers?)`. It does not wrap an `ApiSession` (`apiSession.ts` exposes only `call(method, path, options)`): 04's read-only batch uses `session.call('GET', …)` directly, and reads with no or a malformed Bearer use the plain `api` fixture. `expectSameNotFound(responses, absent)` asserts every response is `404 NOT_FOUND` with `no-store`, all bodies equal apart from `requestId`, and none holds a value of `absent`.
- `seedAccountOrders(http, customer, count, product)`: `placeAccountOrderThroughApi` `count` times; returns the Tracking Numbers newest first. Each placement signs in twice (cart seed and placement), so 02 and 30 set `test.setTimeout` for about 46 Argon2 sign-ins per browser.
- `rawAccountPlacement(http, auth, lines, address, expectedTotal)`: one raw `POST checkoutRoutes.accountOrders` with `auth`'s headers and no cart seed or status check, for 12's refused placement.
- Page objects: `historyUi(page)` (heading, table, `row(trackingNumber)`, chip, pager buttons and status, empty state, alert, **Try again**); `detailUi(page)` (heading, date line, chip, lines, Delivery, Total, the "Delivery and history" disclosure, not-found view, back link).
- `isHistoryRequest`, `isDetailRequest`: `RequestMatch` values for `holdNext`.
- Privacy: assertion messages name the step. `expectSame` compares Order ids, recipients, contacts, lines, snapshots and bodies as a boolean, and refusals check the status with a fixed message before `expectError`; Playwright locator and URL failures and Tracking Number list diffs may still show synthetic values.

**API log reads** (15, demo 30): take the byte offset of `test-api.log` before the step. After the last request (in 15 the sign-out), `expect.poll` until `hasStatusLog(log, requestId, status)` finds the correlated `HTTP response status=` line of that response's `X-Request-ID`. Then scan `completeLogLines` of the slice after the offset, so a half-written last line is skipped, and assert the absence of each value (as `accountRecoveryRegression.spec.ts`).

**Positive control.** Every test also asserts something that only holds once the feature exists: a `200` history answer holding the expected Order, a rendered row, the empty state or the not-found view after a `404`. A `401`, a `404` or an absent element alone never passes. Every refusal is paired with an accepted owner read in the same test.

## Tags

Each test gets `@t33` and exactly one task tag (`@t33-T5`, `@t33-T6`, `@t33-T7` or `@t33-T8`), plus `@smoke` on 20 and `@regression` on the R1 case 10. Also `@security`, `@outage`, `@recovery`, `@a11y`, `@compat` where listed. Cross-story tags: `@cross-02-33` (later registration), `@cross-03-33` (sign-out elsewhere, expiry), `@cross-11-33` (contact change, account state), `@cross-12-33` (saved-address edit), `@cross-14-33` (Product edits), `@cross-16-33` (Discount end), `@cross-25-33` (Orders from checkout). Staff roles (Ticket 08, S6, C8) are owned by U-B5 and IT-3, so no case carries `@cross-08-33`.

## Coverage

| AC | Browser cases | Unit / backend IT (plan 8.2–8.3) |
| --- | --- | --- |
| AC1 paginated own history and details; current action links | 01, 02, 03, 04, 20 | U-B1, U-B3, U-F2, U-F3, U-F4, IT-1. Action links are navigation only (D8, OQ2); Order actions are delivered by Tickets 27, 35 and 38 |
| AC2 server-side owner and current-account rules; access while closing | 04, 10, 12, 15 | U-B3, U-B5, U-B6, IT-1 (closure), IT-3 |
| AC3 no guest Orders by matching contact or later registration | 01, 10 | IT-1, IT-3 |
| AC4 original snapshot; role-appropriate projection | 03, 04 | U-B4, IT-1 (snapshot). Only the Customer projection exists (D6); delivered in part (D8) |
| AC5 browser and real API | 01, 03, 16, 20; demo 30 | the orders Node test (now `tests/checkout.integration.test.ts`) |
| AC6 unit, integration, contract, regression, sanity, non-functional | every case; existing-spec reruns | U-B*, U-F*, IT-1, IT-3, P-1 |

| C (plan 8.1) | Browser cases | Note |
| --- | --- | --- |
| C1 own Orders, newest first, row opens details | 01, 02 | |
| C2 pages of 20, Previous/Next, past the end, bad `page` | 02 (UI), 04 (API) | |
| C3 snapshot after reprice, rename, deactivation, Discount end, saved-address edit | 03 | IT-1 also |
| C4 guest Order with the same mobile, before and after registration | 01, 10 | mobile only |
| C5 identical `404` for foreign, guest, unknown, malformed; "Order not found" | 01 (UI, with reload), 04 (malformed), 10 | |
| C6 changed contact; old contact reused by another User | 10 (one mobile step) | IT-3 owns the email side |
| C7 no Bearer, ended session → `401`; signed-out browser → `/sign-in` | 12, 20 | role change: IT-3 |
| C8 staff read only their own | none | U-B5, IT-3 |
| C9 closing account reads unchanged; placement `409 ACCOUNT_CLOSING` | 12 | IT-1 also |
| C10 empty history | 01, 21 | |
| C11 load failure, Try again, reload | 16 | |
| C12 "Order placed" → My orders, also after a lost answer | 01, 16 | |
| C13 no internal field; nothing private in URLs, storage, logs; `no-store` | 04, 15 | |
| C14 no partial Order; an Order placed between pages skips no row | none | IT-1 (deterministic insert between page 0 and page 1) |

| Required test | Cases |
| --- | --- |
| I1 | 01 |
| Contract + acceptance, one important failure with reload | 01 (tampered URL not found, reloaded), 03, 04; 16 (load failure, then reload) |
| R1 | 10 (tampering, changed contact, guest credentials independent) |
| Sanity | 20; no probe change: `tools/health-probe.ts` reads only liveness and readiness and holds no credentials, so it cannot read a signed-in history. T7 records the probe row as N/A |
| Security/privacy | 04, 10, 12, 15 |
| Concurrency/recovery (reads) | 16; C14 by IT-1 |
| Accessibility/compatibility | 21; Chrome and Edge for every case; `matrix.spec.ts` |
| UAT | 30 |

| Task | Spec | Cases | Count |
| --- | --- | --- | --- |
| T5 integration and contract | `accountOrdersPages.spec.ts`, `accountOrdersApi.spec.ts` | 01, 02, 03, 04 | 4 |
| T6 regression, security, recovery | `accountOrdersRegression.spec.ts` | 10, 12, 15, 16 | 4 |
| T7 sanity, accessibility, layout | `accountOrdersSmoke.spec.ts`, `accountOrdersA11y.spec.ts` | 20, 21 | 2 |
| T8 demonstration | `accountOrdersDemo.spec.ts` (opt-in) | 30 | 1 |

That is 11 tests per browser, 10 in ordinary runs (the demo is opt-in), so 20 executions on Chrome and Edge. T1–T4 have no browser gate (units and backend ITs carry them); 04 first runs green at T4. Unused ids (05–09, 11, 13, 14, 17–19) are not reused.

## Browser cases

### T5: integration and contract

#### E2E-33-01 I1: history holds only signed-in Orders, across later registration
**File:** `accountOrdersPages`. **AC:** AC1, AC3, AC5. **C:** C1, C4, C5, C10, C12. **Tags:** `@t33`, `@t33-T5`, `@cross-02-33`, `@cross-25-33`.

**Given:** plain-price Product P; mobile M (`syntheticMobile`); `recordPage` on the page.

**Steps:**
1. As a guest in the browser, add P from its card and check out with recipient mobile M (guest Order G1).
2. Register Customer K through `/register` with mobile M (`register`), then open **My orders** from `/account`.
3. Add P, check out and place (account Order A1). On the "Order placed" view follow **My orders**.
4. In a second, signed-out context, `placeGuestOrderThroughApi` places guest Order G2 with recipient mobile M. Place account Order A2 with `placeAccountOrderThroughApi`.
5. Reload the list, open A1 from its row, reload the details, then press Back.
6. Open `/account/orders/<random UUID>`, then reload.

**Assert:**
- Step 2 shows "No orders yet" and **Start shopping** → `/` after a `200` answer with `totalItems: 0`; no row, no pager.
- Step 3 ends on `/account/orders` with A1's row. The guest "Order placed" view of step 1 had no My orders link (guard E2E-25-01).
- After step 5 the list shows A2 then A1 and nothing else, with no pager; the API answer has `totalItems: 2` and exactly those Tracking Numbers. The details URL is `/account/orders/<A1 id>` (`orderIdOf`), show A1's Tracking Number, and survive the reload unchanged. Back returns to the list.
- G1 appears in no response text, DOM text or URL recorded after registration (`recordPage` calls and urls sliced from the index taken at step 2; step 1's guest answer and Order placed view hold it legitimately). G2 appears in none of the run. Database: `orderSnapshot([G1, G2])` is unchanged from placement with `customerUsername` null; `storedOrders({ customer: K })` holds exactly A1 and A2.
- Step 6 shows "Order not found" (heading focused), "We couldn't find this order." and a **My orders** link after a `404`, before and after the reload (the T5 failure with reload).

#### E2E-33-02 Pagination and page turns
**File:** `accountOrdersPages`. **AC:** AC1. **C:** C1, C2. **Tags:** `@t33`, `@t33-T5`, `@cross-25-33`.

**Given:** Customer K with `historyPageSize + 3` (23) account Orders from `seedAccountOrders`; Customer L with one Order.

**Steps:** sign in as K and open **My orders**; press **Next**; press **Previous**; press **Next** again, then reload.

**Assert:**
- Page 1 shows the newest 20 Tracking Numbers in the API's order, "Page 1 of 2", **Previous** disabled.
- **Next** shows the remaining 3 and "Page 2 of 2" with the URL still `/account/orders`; **Next** is disabled and focus is on **Previous** (`usePagerFocus`), not on the body.
- **Previous** shows page 1 again. After the reload, page 1 shows (D13).
- The history requests carry only `?page=0` and `?page=1`. L's Tracking Number appears on no page.

#### E2E-33-03 Details keep the original snapshot
**File:** `accountOrdersPages`. **AC:** AC1, AC4. **C:** C3. **Tags:** `@t33`, `@t33-T5`, `@cross-12-33`, `@cross-14-33`, `@cross-16-33`, `@cross-25-33`.

**Given:** a context with `timezoneId: 'America/Los_Angeles'`; discounted Product A (`seedDiscountedProduct`) and a Box Product B; Customer K with one saved address S (`AddressApi`), signed in with `signInWithCart`.

**Steps:**
1. K places A × 2 and B × 1 in the browser, delivering to S.
2. As Admin, reprice and rename A, end its Discount (`discountApi(admin).end` on the `allDiscounts` entry for `discountId`) and deactivate B. K edits S (`AddressApi.update` with `addressEdit`).
3. K opens the Order from **My orders** and opens "Delivery and history".

**Assert:**
- The details match `storedOrders` for the Order: original names, line meta "{saleUnit} · 2 × ৳ …", line totals, Delivery = `illustrativeDeliveryFee`, Total; "{date time} · Cash on Delivery" in Asia/Dhaka (`formatDateTime`), not Los Angeles time; chip text "Placed".
- The disclosure is closed on arrival. Opened, it shows S's original recipient, mobile, address and city (not the edit) and "Placed" with the same time.
- The API detail passes `expectOrderDetail`; `summary.saving` equals the stored `savingTotal` and is above `0.00` (the page shows no saving row).
- `main` holds no button and no Cancel, refund, payment, progress-step or "Originally ৳" text. The list row shows the same total and "Placed".

#### E2E-33-04 API contract, bounds and read-only reads
**File:** `accountOrdersApi`. **AC:** AC1, AC2, AC4. **C:** C2, C5, C13. **Tags:** `@t33`, `@t33-T5`, `@security`.

**Given:** Customer K with three Orders.

**Assert:**
- List (`page` absent and `page=0`) and each detail pass `expectHistoryPage`/`expectOrderDetail` with exact key sets and no `forbiddenOrderKeys`; `no-store`, `X-Request-ID`, no `Set-Cookie`. A list item holds no delivery or line data.
- `?page=1` answers `200` with `items: []` and `totalItems: 3`. `?page=abc` and `?size=50` answer `400 INVALID_REQUEST` with the bounded envelope, echoing nothing.
- An upper-case form of a real Order id and a random UUID answer identical `404`s (`expectSameNotFound`).
- Every table except `user_sessions`, `user_session_refresh_tokens` and `outbox_events` (`tableFingerprints` of that exclusion list) is unchanged across a batch of list and detail reads sent on an `ApiSession` for K, taken right after `ApiSession.refresh()` so no renewal falls inside the batch (as `accountRecoveryApi.spec.ts`). Tables Ticket 26 adds for delivery state join the list at the merge.

### T6: regression, security and recovery

#### E2E-33-10 R1: tampering reveals nothing; contacts never link Orders
**File:** `accountOrdersRegression`. **AC:** AC2, AC3. **C:** C4, C5, C6. **Tags:** `@t33`, `@t33-T6`, `@regression`, `@security`, `@cross-02-33`, `@cross-11-33`, `@cross-25-33`.

**Given:** Customer K (mobile M1) with Order A; Customer L with Order B (id from L's own list); guest Order G with recipient mobile M1 (`placeGuestOrderThroughApi`, id from `orderIdOf`); a random UUID U; `badId` = `not-a-uuid`.

**Steps:**
1. As K at the API, read A, B, G, U and `badId`. Read the list with `?userId=<random UUID>`.
2. As K in the browser, open `/account/orders/<B id>`, `/<G id>` and `/<U>`.
3. K changes the mobile to M2 (`ProfileApi.save`). The change revokes K's other sessions (`ContactChangeSecurity.changed`), so K signs in again in the browser, and K's later API reads use `historyApi` over the `ProfileApi` that saved. Customer N registers with M1. K and N each open **My orders**.

**Assert:**
- A is `200` (control). B, G, U and `badId` pass `expectSameNotFound` with none of B's or G's values. `?userId=` answers `400 INVALID_REQUEST`, and the plain list is exactly [A].
- The three pages show the same not-found `main` text with none of B's or G's product names, totals or recipient.
- After step 3, K still sees exactly A; N sees the empty state after a `200` with `totalItems: 0`.
- `orderSnapshot([G])` is unchanged by every read and sign-in: `customerUsername` null and the verifier present (guest credentials independent). `orderSnapshot([A])` is unchanged.

#### E2E-33-12 Signed out, ended and closing sessions
**File:** `accountOrdersRegression`. **AC:** AC2. **C:** C7, C9. **Tags:** `@t33`, `@t33-T6`, `@security`, `@cross-03-33`, `@cross-11-33`, `@cross-25-33`.

**Given:** Customer K with Orders A and A2. `setAccountState(K, 'CLOSURE_REQUESTED')` is undone to `ACTIVE` in `finally` (as E2E-25-05).

**Steps:**
1. Signed out, open `/account/orders` and `/account/orders/<A id>`. Through the API, read list and detail with no token and with a malformed Bearer.
2. K signs in and opens A's details. End the session on the server as a sign-out elsewhere (`page.request` logout, as `endSessionElsewhere` in `accountCartRegression.spec.ts` R-1; that helper is local to the spec, so 12 keeps its own copy). Follow **My orders** straight away: the revoked session is refused on the next read (as R-1 clicks right after the logout).
3. K signs in again and opens A. While `ACTIVE`, seed one cart line and take its quote. Set `CLOSURE_REQUESTED`, reload the details, then open **My orders**. Place through `rawAccountPlacement` with that quote's total.

**Assert:**
- Step 1 lands on `/sign-in` and sends no history request; the API answers `401 AUTHENTICATION_REQUIRED` with `no-store` and only the envelope keys.
- Step 2 ends on `/sign-in` with the status "Your session has expired. Please sign in again."; A's details are gone from the DOM.
- Step 3: A's details load (control). While closing, the details text, the list and both API bodies equal those read before the state change (whole history, read-only, OQ1). The placement answers `409 ACCOUNT_CLOSING` (`expectCheckoutError`), and the list still holds A and A2 only.

#### E2E-33-15 Private data stays out of URLs, titles, storage, console and logs
**File:** `accountOrdersRegression`. **AC:** AC2, AC4. **C:** C13. **Tags:** `@t33`, `@t33-T6`, `@security`.

**Given:** the byte offset of `test-api.log`; `recordPage`; Customer K with an email and two Orders to different typed recipients (`placeAccountOrderThroughApi` sends only a typed address); Customer L with Order B.

**Steps:** browse the list, open both details and their disclosures, reload, open `/account/orders/<B id>` (not found), then sign out and keep the sign-out's `X-Request-ID`.

**Assert:**
- Tracking Numbers appear in no recorded URL (`recordPage` records the main-frame URLs and the API-origin `/api/` requests with their queries; scanned with `urlScanText`), document title, `storedText` or console message. The details title is "Order details".
- Order ids appear only as the last path segment of `/account/orders/<id>` and `/api/user/me/orders/<id>`, never in a query.
- The recipient names, mobiles and addresses, K's email and password, the access token and the product names (each in `encodedForms`) appear in no URL, `storedText` or console message.
- API log: poll for the correlated status line of the sign-out, then scan only complete lines after the offset. The slice holds that `HTTP response status=` line (positive control) and none of the Tracking Numbers, Order ids, names, mobiles, addresses or product names.
- List responses carry no delivery or line data. The `404` for B holds none of B's values. Web storage holds no history or details.

#### E2E-33-16 Load failures, retry, freshness and a lost placement answer
**File:** `accountOrdersRegression`. **AC:** AC1, AC5. **C:** C11, C12. **Tags:** `@t33`, `@t33-T6`, `@outage`, `@recovery`, `@cross-25-33`.

**Given:** Product P; Customer K with at least one Order, signed in with the list open.

**Steps:**
1. Arm `holdNext(page, isHistoryRequest)`, reload the list (the first load), release it with `fail`, then press **Try again**.
2. With the list open, place an Order through `placeAccountOrderThroughApi`, then reload.
3. Open a row's details with `holdNext(page, isDetailRequest)` armed first, release it with `fail`, then reload.
4. In the browser, check out with `loseCheckoutAnswer(page, isPlacementRequest)`; place; wait for `arrived()`; `stop()`; press **Try again** and follow **My orders** from the replayed Order placed view; then `page.goto('/account')` (a full load) and follow **My orders** from it.

**Assert:**
- Step 1 shows the alert with **Try again** outside it, and neither the empty state nor rows. After **Try again** the rows show.
- After step 2's reload the new Order is first.
- Step 3 shows the details' alert, not the not-found view. The reload shows the details.
- Step 4: the server stored the Order (`storedOrders({ customer: K })` grew by one); the replay shows the same Tracking Number, and both My orders routes list it exactly once, first (C12).

### T7: sanity, accessibility and layout

#### E2E-33-20 Smoke
**File:** `accountOrdersSmoke`. **AC:** AC1, AC6. **C:** C1, C7. **Tags:** `@t33`, `@t33-T7`, `@smoke`.

**Steps:** an API-seeded Customer with one Order; sign in; open **My orders** from `/account`; open the row. Then read the list without a Bearer token.

**Assert:** the row and the details show the Tracking Number and total. The API call answers `401 AUTHENTICATION_REQUIRED` with `no-store` and `X-Request-ID`. The body's duration is recorded in the evidence, not asserted.

#### E2E-33-21 Keyboard, focus, labels and the 375 px and 1280 px layouts
**File:** `accountOrdersA11y`. **AC:** AC6. **C:** C1, C5, C10, C11. **Tags:** `@t33`, `@t33-T7`, `@a11y`, `@compat`.

**Given:** Customer K with one Order; Customer E with none.

**Steps:** keyboard only at 375 px: from `/account` Tab to **My orders** and press Enter; Tab to the row link and press Enter; on the details Tab to "Delivery and history" and press Enter to open it, then Shift+Tab back to the **My orders** link above the heading (plan 7.3) and press Enter. Open `/account/orders/<random UUID>`. Repeat the layout checks at 1280 px, for E's empty state and for a failed load (`holdNext` with `fail`).

**Assert:**
- The table has a caption and column headers for screen readers; each row link's name is the Tracking Number; status is the text "Placed", not colour alone.
- The disclosure opens from the keyboard and shows the delivery snapshot. The not-found heading receives focus; the failure alert is `role="alert"`.
- `expectTargets` at both widths on exactly: `/account`'s **My orders** link; the list row link (`historyUi.row(trackingNumber)`, `a.orders-link`); the details back link **My orders** and the "Delivery and history" `summary`; the not-found **My orders** link; E's **Start shopping**; the failure state's **Try again**. The focus ring is amber (`accentColour`).
- `horizontalOverflow` is 0 for the list, the empty state, the details with the disclosure open, the not-found view and the failure state at both widths. The Tracking Number shows on one line at 375 px. (Pager focus is checked in 02.)

### T8: demonstration

#### E2E-33-30 Demonstration
**File:** `accountOrdersDemo`. **C:** C1–C6, C8, C9, C13. **Tags:** `@t33`, `@t33-T8`. Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository, as `accountRecoveryDemo.spec.ts`.

It runs plan section 1's demo steps in the browser and API, with synthetic values: a guest Order G1 with mobile M; Customer K registered with M placing K1 (saved address) and K2 (typed address); My orders showing K2, K1 only; K1's details unchanged after the Admin's catalog and Discount changes and K's saved-address edit; four identical `404`s for L's id, G1's id, a random UUID and `not-a-uuid`; K's email change leaving the history unchanged (the guest side is mobile-only, step 2; the change revokes K's other sessions, so K signs in again in the browser and K's API reads use `historyApi` over the `ProfileApi` that saved); the Discount ended through its `allDiscounts` entry, as 03; 21 more Orders paged by **Next** and `?page=99` answering `200` empty; the closing account still reading with checkout `409` (cart line and quote taken while `ACTIVE`, then `rawAccountPlacement`, as 12); a Moderator who placed an Order seeing only it; and the API log read as in 15. It writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases, holding no Tracking Number, Order id, password, mobile or address.

## Owned by unit and backend IT

Not browser cases; names follow plan 8.2–8.3 (IT-2, IT-4 and IT-5 are retired into IT-1).

| Behavior | Owner |
| --- | --- |
| `page` and `orderId` parsing matrices, other query keys, offset overflow | U-B1, U-B2, U-B3 |
| Owner filter from the principal only; staff roles see only their own (C8); role change and revoked session `401` | U-B3, U-B5, IT-3 |
| Email contact changes and an email reused by another User (C6) | IT-3 |
| Closure (C9) beyond the browser check | IT-1 |
| Closure-aware action projection | N/A: no Order action exists (D8, OQ2); Tickets 27, 35 and 38 add each action with its closure rule |
| Snapshot mapping and saved-address delete | U-B4, IT-1 |
| No partial Order; an Order placed between page 0 and page 1 skips no row (C14) | IT-1, one controlled insert, no writer threads |
| Statement count independent of Order and line counts | P-1 |
| Client states, projections, pager, focus, links | U-F1–U-F4 |

**Vitest integration test** the orders Node test (now `tests/checkout.integration.test.ts`) (plain Node, real API, plan 8.4): list `401` without a Bearer token; an account placement, then list `200` holding it and detail `200`; a random UUID `404` with the bounded envelope. Skipped when `MEDI_WISH_TEST_SCHEMA` is unset, like `checkout.integration.test.ts`.

## Existing specs affected

Never delete coverage; record each change on the spec's mirror page.

- **Edit:** `matrix.spec.ts` adds `/account/orders` (empty state) to its four-width layout and Tab walk. The `/account` walk picks up the new **My orders** link without an edit. No side navigation is added, so `profile`, `addresses` and `journey` locators are unchanged.
- **Rerun unchanged, as guards:** `checkoutPages.spec.ts` (E2E-25-01: the guest view still has no My orders link; 02, 03, 07, 13 cover the account views that gain it), `checkoutRecovery.spec.ts` (08b: **View cart** beside **Continue shopping**), `checkoutA11y.spec.ts`, `checkoutSmoke.spec.ts`, `cartRegression.spec.ts`, `accountCartRegression.spec.ts`, `accountRecovery*.spec.ts`, `staffRoles.spec.ts`, `profile.spec.ts`, `addresses.spec.ts`, `privacy.spec.ts`, `journey.spec.ts`. No schema change, so no `addressesDatabase.spec.ts` rerun is needed for this ticket.

## Commands

From the worktree's `frontend`, with the 55433 cluster up and `backend/target/medi-wish.jar` built. If 18115 or 3115 is in use, do not wait and do not stop the other process; set the shift instead.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd ..\backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t33-T5"          # loop, one task at a time
npx playwright test --grep "@t33"                              # every case, both browsers (30 skips without the demo folder)
npx playwright test --grep "@cross-(02|03|11|12|14|16|25)-33"
npx playwright test checkoutPages checkoutRecovery checkoutA11y checkoutSmoke matrix
npx vitest run --project unit tests/orderHistorySupport.test.ts tests/checkoutSupport.test.ts
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

A task's gate is its `@t33-T<n>` tag plus every earlier gate of this ticket. Never run `npm run verify` and Playwright together (both build `.next`). Never run Maven while an API started from the jar is running. Any API started by hand needs `$env:APP_CHECKOUT_DELIVERY_FEE='17.25'`. The demo runs with `$env:MEDI_WISH_DEMO_DIR` set to an absolute folder outside the repository.

**Before the story closes**, on both browsers:

```powershell
npx playwright test accountOrders checkout cartRegression accountCartRegression accountRecovery staffRoles profile addresses privacy journey matrix
```

**Once, after the merge into `dev`:** the backend `.\mvnw.cmd -o verify`; the frontend `npm run verify`, then `npm run test:integration` and `npm run probe` against the test API, then the full `npx playwright test` on Chrome and Edge.

## Verification

Record each run here with the revision, date, commands and counts per file and browser. Keep environment blocks separate from failures.

**2026-12-07, test-first authoring on `d9aad1a` plus the uncommitted test files (no feature code).** From `frontend`:
- `npx tsc --noEmit`: pass.
- `npx eslint` on the changed and new test files (`accountOrders*.spec.ts`, `orderHistorySupport.ts`, `checkoutSupport.ts`, `matrix.spec.ts`, `orderHistorySupport.test.ts`, `checkoutSupport.test.ts`, the orders Node test (now `tests/checkout.integration.test.ts`)) `--max-warnings 0`: pass.
- `npx vitest run --project unit tests/orderHistorySupport.test.ts tests/checkoutSupport.test.ts`: 2 files, 31 tests passed (16 + 15; SQL mocked, no database needed).
- `npx playwright test --list --grep "@t33"`: 22 tests in 6 files, 11 on chrome and 11 on msedge (the demo is listed and skips at run time without `MEDI_WISH_DEMO_DIR`). `matrix.spec.ts` still lists.
- Not run: the browser specs (expected red until T4–T7) and the orders Node test (now `tests/checkout.integration.test.ts`) (needs the test API).

Implementation notes: the orders Node test (now `tests/checkout.integration.test.ts`) reads through the real session client's `authenticatedFetch`, since `src/lib/orders.ts` does not exist yet; demo 30 places G1 through `placeGuestOrderThroughApi` rather than the browser checkout; 04 pins the `400` message to the fixed bounded text instead of scanning for the echoed query.

**2026-12-07, implementation on the ticket branch.** From `frontend`, with `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`:
- At `bcf0b65`, `npx playwright test --grep "@t33|@t25"` (Chrome and Edge): 46 passed, 2 skipped (opt-in demos), 4 failed. E2E-33-01 and E2E-33-15 timed out on both browsers because the frontend left two response bodies unread: the Order details `404` and the registration `201`. Playwright's `response.text()` therefore never settled. Fixed in `75ed462`, with unit tests.
- At `75ed462`: `--grep "E2E-33-01|E2E-33-15"` 4 passed (both browsers); `--project=chrome --grep "@t33"` 10 passed, 1 skipped (the demo); `journey.spec.ts` and `privacy.spec.ts` 3 passed. the orders Node test (now `tests/checkout.integration.test.ts`) under `startTestApi`: 2 passed.

**2026-12-08, post-merge sanity on `dev` at `91f4653`** (Ticket 33 merged as `4918503`, then Ticket 26). The jar was rebuilt with `.\mvnw.cmd -o -q package -DskipTests`, and the Playwright web server built the frontend. Since 2026-12-08 the post-merge check is the sanity set only, not the full suites.
- `npx playwright test --grep "E2E-33-20"`: 2 passed (Chrome and Edge, 1.9 min).
- `npm run probe` under `startTestApi`: liveness and readiness `up`.
- Before the scope changed, a full run at `4918503` was blocked by the environment, not by product failures:
  - `npm run verify` passed, with 2,077 unit tests.
  - Backend ITs were refused by `TestDatabase` because the role from the backend `.env` has elevated rights.
  - The shared cluster 55433 crashed at test 71 of the browser run.
  - Four Node integration tests (tickets 07, 12, 25 and 33) exceeded vitest's 5 s default on the freshly restarted cluster.

## Review log

**Round 1 (2026-12-06).** Reconciled with the implementation plan: Order UUID in the detail path, fixed size 20, no `actions`, `page` as component state, plan copy and no side navigation. Cases 11, 13 and 14 were folded into 10, 12 and 04; the Moderator and Admin blocks and the parsing matrices moved to their unit and IT owners; C12's lost answer joined 16 and a tampered-URL not-found with reload joined 01; the saved-address edit joined 03; Order immutability compares `orderSnapshot` (no outbox); log reads poll for the correlated status line and scan complete lines only. Aligned after the plan's round 1: IT-2, IT-4 and IT-5 retired into IT-1; decisions D1–D16. Rejected: a plain reload as the expiry step of 12, because the sign-out elsewhere clears the context's refresh cookie (`RefreshCookieAdapter.clear`), so a reload is a signed-out load without the expiry status; 12 follows an in-app link after the token lifetime instead (as `accountCartRegression.spec.ts` R-1) (superseded by round 4).

**Round 2 (2026-12-06).** Applied: the contact change revokes K's other sessions, so 10 and 30 sign K in again and reuse the saving `ProfileApi`; 01 scopes G1's absence to calls after registration; 12 and 30 seed the cart and quote while `ACTIVE` and refuse through `rawAccountPlacement`; 21 reaches the back link with Shift+Tab; 04 fingerprints on an `ApiSession` after `refresh()`; 15 polls on the sign-out; 16 gains a Given; 10 tampers with a random `userId` and gains `@cross-25-33`; `test.setTimeout` for 02 and 30; reuse list, demo C6 and the probe N/A reason. Rejected: C7 in demo 30's C list, because plan section 1's demo has no signed-out or `401` step.

**Round 3 (2026-12-06).** Applied: 44 px through the plan's `.orders-link`/`.order-more > summary` rule, with 21 naming every measured locator; `historyApi(auth: ProfileApi)` for 10 and 30; Discount end through `allDiscounts` in 03 and 30; 15 drops the saved-address Order (no API path); `expectHistoryPage` compares parsed instants with the `id` tie-break only on equal strings, and `expectOrderDetail` takes the id and `placedAt` from the list or placement answer; 04's fingerprint wording; 16 arms `holdNext` before a reload or row open. Aligned with the plan's round 3 (`placedAt` fraction, IT-1 order).

**Round 4 (2026-12-06).** Applied: `historyApi` does not wrap an `ApiSession`, so 04 batches through `session.call` and no-Bearer reads use the plain `api` fixture; 12 follows My orders straight after the logout (no wait) with its own `endSessionElsewhere` copy; 16 step 4 also presses Try again and follows My orders from the replayed view; 15 states the `recordPage` URL scope. Aligned with the plan's round 4 (`CatalogTestApi` fixture, Admin-route role change, split summary rule).

**Round 5 (2026-12-06, final).** Applied: 16 step 4 reaches `/account` by `page.goto('/account')` (a full load) before following My orders; the round 1 note on 12's expiry step marked superseded by round 4. Aligned with the plan's round 5 (the backend fixture is `AccountCartApi.register(role, mobile, email)` with `signIn(Account)`, not `CatalogTestApi`; no E2E impact). Review complete (5 rounds), ready for implementation.
