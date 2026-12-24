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

**New, in `tests/browser/checkoutSupport.ts`:**
- `placeGuestOrderThroughApi(playwright, lines, recipient)`: its own request context, CSRF token, `cartApi.quote` for `expectedTotal`, `POST` guest binding then guest placement, checked with `expectPlacementResponse(response, { status: 201, guest: true })`, context disposed. Returns `{ trackingNumber, password }`; the password stays in test memory and is never printed.
- `orderIdOf(trackingNumber)`: the Order UUID by `psql` (Tracking Number checked against `trackingNumberPattern` first). The only way to name a guest Order's id; another Customer's id is taken from that Customer's own list.

**New, `tests/browser/orderHistorySupport.ts`** (not a spec), unit-tested by `tests/orderHelpers.test.ts`:
- Contract: `orderHistoryRoutes`, `historyPageSize = 20`, `orderHistoryCopy` (the plan's `orders` strings), the key lists `historyPageKeys`, `historyItemKeys`, `orderDetailKeys`, `detailLineKeys`, `detailSummaryKeys`, `detailDeliveryKeys`, and `forbiddenOrderKeys` (`actions`, `genericName`, `unitSaving`, `placementId`, `requestFingerprint`, `guestBindingHash`, `customerUserId`, `pricedOn`, `itemType`, `itemId`, `mrp`, `sellingPrice`, `username`, `outbox`). `expectHistoryPage(body, { page })` checks exact keys, `size: 20`, `items.length ≤ 20`, money strings and the order: `Date.parse(placedAt)` non-increasing, and `id` descending only where the raw `placedAt` strings are equal (`Instant.toString` prints 0, 3 or 6 fraction digits; unit rows `…30Z` vs `…30.123Z`). `expectOrderDetail(body, stored: StoredOrder, { id, placedAt })` checks the detail against the database snapshot; `StoredOrder` holds neither the Order id nor `placed_at`, so both come from the list item or the placement answer. Both pure.
- `orderSnapshot(trackingNumbers)`: `storedOrders` without `outbox`. Ticket 26 processes outbox rows, so Order immutability is compared on this, never on `orderRowFingerprint`.
- API: `historyApi(auth: ProfileApi)` over the given client's headers (a contact change revokes other sessions, so a spec passes the `ProfileApi` that saved instead of building a second one) with `list(query?)`, `detail(orderId)` and `raw(pathAndQuery, headers?)`. It does not wrap an `ApiSession` (`apiSession.ts` exposes only `call(method, path, options)`): 04's read-only batch uses `session.call('GET', …)` directly, and reads with no or a malformed Bearer use the plain `api` fixture. `expectSameNotFound(responses, absent)` asserts every response is `404 NOT_FOUND` with `no-store`, all bodies equal apart from `requestId`, and none holds a value of `absent`.
- `seedAccountOrders(http, customer, count, product)`: `placeAccountOrderThroughApi` `count` times; returns the Tracking Numbers newest first. Each placement signs in twice (cart seed and placement), so 02 and 30 set `test.setTimeout` for about 46 Argon2 sign-ins per browser.
- Page objects: `historyUi(page)` (heading, table, `row(trackingNumber)`, chip, pager buttons and status, empty state, alert, **Try again**); `detailUi(page)` (heading, date line, chip, lines, Delivery, Total, the "Delivery and history" disclosure, not-found view, back link).
- `isHistoryRequest`, `isDetailRequest`: `RequestMatch` values for `holdNext`.
- Privacy: assertion messages name the step. `expectSame` compares Order ids, recipients, contacts, lines, snapshots and bodies as a boolean, and refusals check the status with a fixed message before `expectError`; Playwright locator and URL failures and Tracking Number list diffs may still show synthetic values.

**API log reads** (E2E-33-15): take the byte offset of `test-api.log` before the step. After the last request (in 15 the sign-out), `expect.poll` until `hasStatusLog(log, requestId, status)` finds the correlated `HTTP response status=` line of that response's `X-Request-ID`. Then scan `completeLogLines` of the slice after the offset, so a half-written last line is skipped, and assert the absence of each value.

**Positive control.** Every test also asserts something that only holds once the feature exists: a `200` history answer holding the expected Order, a rendered row, the empty state or the not-found view after a `404`. A `401`, a `404` or an absent element alone never passes. Every refusal is paired with an accepted owner read in the same test.

## Tags

Each present case carries `@t33` and one task tag (`@t33-T5`, `@t33-T6` or `@t33-T7`). Staff roles (Ticket 08, S6, C8) are owned by U-B5 and IT-3.

## Browser cases

Ticket 71 merged the browser specs. These are the present cases for this ticket; the Ticket 71 coverage map (`71-coverage-map.md`, ticket-drafts folder) says where each earlier case is proved now.

| Case | Spec | Browsers | Tags (all also `@t33`) | Proves |
| --- | --- | --- | --- | --- |
| E2E-33-01 | [`accountOrders.spec.ts`](tests/browser/accountOrders.spec.ts.md) | Chrome, Edge | `@t33-T5 @smoke @cross-02-33 @cross-12-33 @cross-14-33 @cross-16-33 @cross-25-33` | a Customer sees only the Orders placed while signed in, opens one, and it stays as placed after catalog edits (AC1, AC3, AC4, AC5) |
| E2E-33-15 | `accountOrders.spec.ts` | Chrome, Edge | `@t33-T6 @regression @security @cross-02-33 @cross-11-33 @cross-25-33` | another account, guest or unknown Order gives one Order not found page, and Order data stays out of URLs, storage and the log (AC2, AC3) |
| E2E-33-12 | `accountOrders.spec.ts` | Chrome | `@t33-T6 @security @cross-03-33 @cross-11-33 @cross-25-33` | signed out or ended elsewhere: sign-in opens and no Order detail stays on the page (AC2) |
| E2E-33-21 | `accountOrders.spec.ts` | Chrome, Edge | `@t33-T7 @a11y @compat` | history and detail work by keyboard at 375 and 1280 px in every state (AC6) |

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

`matrix.spec.ts` covers `/account/orders`. Ticket 71 merged or removed the other specs this section listed; the present specs that share these flows are `checkout.spec.ts`, `cart.spec.ts`, `accountCart.spec.ts`, `accountRecovery.spec.ts`, `staffRoles.spec.ts`, `profile.spec.ts`, `addresses.spec.ts`, `privacy.spec.ts` and `journey.spec.ts`.

## Commands

From the worktree's `frontend`, with the 55433 cluster up and `backend/target/medi-wish.jar` built. If 18115 or 3115 is in use, do not wait and do not stop the other process; set the shift instead.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd ..\backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t33-T5"          # loop, one task at a time
npx playwright test --grep "@t33"                              # every case, both browsers
npx playwright test --grep "@cross-(02|03|11|12|14|16|25)-33"
npx playwright test checkout.spec.ts matrix.spec.ts
npx vitest run --project unit tests/orderHelpers.test.ts tests/cartCheckoutHelpers.test.ts
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

A task's gate is its `@t33-T<n>` tag plus every earlier gate of this ticket. Never run `npm run verify` and Playwright together (both build `.next`). Never run Maven while an API started from the jar is running. Any API started by hand needs `$env:APP_CHECKOUT_DELIVERY_FEE='17.25'`.

**Before the story closes**, on both browsers:

```powershell
npx playwright test accountOrders.spec.ts checkout.spec.ts cart.spec.ts accountCart.spec.ts accountRecovery.spec.ts staffRoles.spec.ts profile.spec.ts addresses.spec.ts privacy.spec.ts journey.spec.ts matrix.spec.ts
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
