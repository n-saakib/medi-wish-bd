# Ticket 25 E2E development contract

Place one durable COD Order from guest or account checkout, branch `ticket-25-cod-checkout` cut from `dev` and fast-forwarded to `dev` at `2f35477` (Ticket 07 account recovery, Ticket 24 cart `accountState`, `MEDI_WISH_TEST_PORT_SHIFT`). **Status: reviewed (5 rounds); specs and helpers written test-first and reviewed once (round 6), feature code not yet written; red run not yet recorded (2026-12-06).** At that date the five checkout spec files, `checkoutSupport.ts` and the edits to existing specs existed uncommitted on the branch; Ticket 71 later merged the five files into [`checkout.spec.ts`](tests/browser/checkout.spec.ts.md). Routes, codes, tables and copy follow `25-implementation-plan.md` ("the plan") and the user decisions of 2026-12-06; the few items still tentative are listed under [Open items](#open-items).

## Accepted behavior

From `/cart`, a guest or an active signed-in User opens `/checkout` and enters a recipient name, mobile, address and city. A signed-in User can also pick a saved address, with the default preselected. **Place order** creates one COD Order. The Order is a snapshot: Products, Sale Units, prices, Discounts, the fixed Delivery Fee, the original total and the recipient. It never references `saved_addresses`. The Order also gets a non-sequential Tracking Number `MW-XXXX-XXXX` (Crockford Base32) and one `ORDER_PLACED` outbox row. Any signed-in User, staff included, may place an account Order (DECISIONS S6; user decision 2026-12-06).

A guest sees a generated password `XXXX-XXXX-XXXX` once, next to the Tracking Number, and the guest tab cart is emptied. Only an Argon2 verifier is stored. Retrying the same placement returns the same Order and never shows or rotates the password; a guest replay shows the Tracking Number and "Contact Medi Wish support to get a new password." Changed input under the same placement identity conflicts. A deliberate new checkout with the same contents creates a new Order.

Placement is refused for a changed price, Discount or cart, an inactive or unknown Product, a tampered total and a closing account. A placed account Order empties the account cart in the same transaction. After an account Order placed with a manual address, the Customer is offered Ticket 12's **Save address** action; it runs after the Order commits, so a refusal leaves the Order as it is.

## Contract under test

From the plan (sections 3–5, 7). Specs import these names from one place (`checkoutSupport.ts`), never retype them.

| Item | Value |
| --- | --- |
| Pages | `/checkout`; the "Order placed" view replaces the form in React state on `/checkout` (no route, no URL parameter) |
| Routes | `GET /api/checkout/delivery-fee` → `{"deliveryFee":"17.25"}`; `POST /api/checkout/guest-binding` (CSRF) → `204` + `MW_GUEST_CHECKOUT`; `POST /api/checkout/guest-orders` (binding cookie + CSRF); `POST /api/user/me/orders` (Bearer, any signed-in role) |
| Placement identity | `placementId` (UUID) in the JSON body; scope = binding hash (guest) or User (account) |
| Guest binding | `MW_GUEST_CHECKOUT`: HttpOnly, `SameSite=Lax`, `Path=/api/checkout`, browser-session cookie (no `Max-Age`/`Expires`); only its SHA-256 is stored |
| Success | `201` new (`guestPassword` only on guest `201`), `200` replay with `"replayed": true` and never `guestPassword`; responses carry no address, name, mobile or lines |
| Errors | `409 CHECKOUT_CHANGED` (names no Product), `409 PLACEMENT_CONFLICT` (adds the caller's existing `trackingNumber`, never a password), `409 ACCOUNT_CLOSING`, `400 INVALID_REQUEST`, `401 AUTHENTICATION_REQUIRED`, `403 ACCESS_DENIED` (no binding, no CSRF), `404 NOT_FOUND` (foreign `savedAddressId`); no in-progress code |
| Unknown outcome | network error, timeout or `5xx`: the form is locked and **Try again** resends the same id and body; a `PLACEMENT_CONFLICT` shows the "already placed" view and mints no new id. A reload or session change empties and unlocks the form but keeps the stored id: an identical resubmission replays, a different one conflicts. A committed account Order has already emptied the account cart, so after a reload the account sees the empty cart; it can replay only once the cart holds the same lines again |
| Changeset | `025-orders` (after `024-account-recovery`) |
| Tables | `orders` (holds `placement_id`, `request_fingerprint`, `guest_binding_hash`, `guest_password_verifier`), `order_lines`, `outbox_events` (no payload) |
| Client storage | `sessionStorage['mediwish.checkout'] = {"v":1,"placementId":"…","mode":"guest"\|"account"}` only; cleared only on `201`, `200` replay, `409 PLACEMENT_CONFLICT` or a guest `403` outside an unknown outcome; a record of the other mode is ignored, never deleted; untouched while the session restores (plan E9); guest cart key `mediwish.cart` |
| Copy | `checkout` namespace in `messages/en.json`, mirrored in a `checkoutCopy` test constant; e.g. "Prices or availability changed. New total {total}. Review and place your order again." |
| Formats | `trackingNumberPattern` `^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`; `guestPasswordPattern` `^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$` |

## Environment

- Native Windows. Activate the tools with `. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"`. Use the PostgreSQL 18 **UTF-8 test cluster 55433**; Bengali text fails on 55432. Start it detached and never stop it while other `mw_*` sessions are connected.
- `testApi.ts` global setup starts `backend/target/medi-wish.jar` on a run-owned role and schema, with API `18115` and site `3115` (outage sites 3116–3118). Other worktrees use the same ports. **If 18115 or 3115 is busy, do not wait and never stop the other process:** set `$env:MEDI_WISH_TEST_PORT_SHIFT='100'` (any free offset 1–1000) before the run; it moves the API, the site, 3116–3118 and the CORS list together, with no code edit. Access tokens last 10 s, so every account case works across a token refresh.
- **Delivery Fee.** The API refuses to start without `APP_CHECKOUT_DELIVERY_FEE`, and `apiEnvironment` drops every inherited `APP_*` variable, so `testApi.ts` sets `APP_CHECKOUT_DELIVERY_FEE: illustrativeDeliveryFee` in the `spawn` environment. Without it every browser test of every ticket fails in global setup, so this edit, one expectation in `tests/testApi.test.ts` (spawned environment) and both mirrors land in the same commit as the backend `DeliveryFee` (T2), not with T5. `illustrativeDeliveryFee = '17.25'` is defined and exported once in `testApi.ts` (a leaf module, next to `accessTokenLifetimeMs`); `checkoutSupport.ts` re-exports it and every assertion reads it. `testApi.ts` must not import from any `*Support.ts`: `playwright.config.ts` loads it first, and `cartSupport.ts` reads its `apiUrl` at module top level, so a cycle fails every run. Never copy it into application defaults, `messages/` or docs as a launch fee.
- **Time guards live in helpers, not case lists.** The helper that seeds a discounted Product calls `assertAwayFromDhakaMidnight()`; only case 01 uses one, every other case seeds plain-price Products. The helper that presses **Save address** calls `assertAwayFromDhakaPeriodStart()`.
- Never run `npm run verify` and Playwright together, because both build `.next`. Never run Maven while an API started from the jar is running.

## Fixtures and helpers

All data is synthetic and created per test, so no case depends on run order. Reuse the existing helpers: `seedCartProduct`, `repriceProduct`, `deactivateProduct`, `writeStoredCart`, `accountCartApi`, `watchStorageWrites`, `signInWithCart` (Customers only: it expects `/account`), `loadWithAccountCart` (`cartSupport.ts`); `signInStaff` (`support.ts`, expects `/staff`); `registerThroughApi`; `AddressApi.register`/`forUser`, `syntheticAddress`; `discountApi`; `syntheticFullName`, `syntheticMobile`, `setAccountState`; `tableFingerprints`, `rolledBackSql`, `apiLogPath` (`testApi.ts`).

New helpers go in `tests/browser/checkoutSupport.ts`, with unit tests in `tests/cartCheckoutHelpers.test.ts`:

- `checkoutCopy`, `trackingNumberPattern`, `guestPasswordPattern`; `illustrativeDeliveryFee` is only re-exported from `testApi.ts`.
- `storedPlacement(page)` reads `mediwish.checkout` as `{v, placementId, mode}`; every case that reads the key uses it.
- `isPlacementRequest` (matches both placement routes) and `isDeliveryFeeRequest`. `loseCheckoutAnswer` lets every matching request reach the server and then resets the connection until `stop()`, returning `{ arrived(), stop() }` like `loseAccountCartAnswer` (the route survives a reload, so each case calls `stop()` before the request that must be answered). A `401` (expired 10 s token, which the page repeats) is fulfilled unchanged and not counted; only other answers are lost, and `arrived()` waits for a lost non-`401` answer; `holdCheckout` holds it before the server; `failCheckout` aborts it with a network error before the server. All take one of the two matchers; the account-cart glob does not match these routes. The plan treats network errors and `5xx` alike, so no `500` variant is needed.
- `storedOrders(scope)`, `orderTableCounts()` and `orderRowFingerprint()` over `orders`, `order_lines` and `outbox_events`.
- `secretForms(password)` returns the displayed form, the canonical form (upper case, no hyphens) and both lower-cased. `tablesContaining(values)` matches case-insensitively and returns only table names, never values. Positive control: it finds the Tracking Number in `orders`.
- `stubClipboard(page)`: an init script replaces `navigator.clipboard.writeText` and records calls; no OS clipboard and no `clipboard-read` permission.
- `checkoutUi(page)` locators and `ready()`, which waits for the page's own state: not `aria-busy`, Total visible and equal to items + fee, and (account) the address choice rendered. `loadWithAccountCart` is used only around a full `page.goto('/checkout')`; each case states whether checkout opens by the **Checkout** link or by `goto`.

Every test has a **positive control** that holds only once the feature exists: a successful placement in the same test, or the loaded `/checkout` state. Refusal steps are followed by a successful placement where the flow allows it; there is no extra setup Order per refusal.

## Tags

Each test gets `@t25`, a task tag (`@t25-T5`, `@t25-T6` or `@t25-T7`) and a kind tag: `@t25-ui`, `@regression`, `@smoke` or `@a11y`. Add `@security`, `@outage`, `@recovery` or `@compat` where they apply. Cross-story tags follow `@cross-NN-MM`: `@cross-03-25` (session refresh), `@cross-12-25`, `@cross-14-25`, `@cross-16-25`, `@cross-20-25`, `@cross-23-25` and `@cross-24-25`.

## Browser cases

All cases are in [`checkout.spec.ts`](tests/browser/checkout.spec.ts.md). Ticket 71 merged the fifteen cases of this contract into eight; rows marked Chrome carry `@chrome-only`, the others run on Chrome and Edge.

| Cases | Browser | Tags (all also `@t25`) | Proves |
| --- | --- | --- | --- |
| E2E-25-01, 25-11 | both | `@t25-T5`, `@t25-T7`, `@t25-ui`, `@smoke` | a guest places a COD Order and sees the Tracking Number and one-time password |
| E2E-25-12 | both | `@t25-T7`, `@a11y`, `@compat` | keyboard-only guest checkout at 320 and 1280 px, blank submit, confirmation |
| E2E-25-10 | both | `@t25-T6`, `@regression`, `@security`, `@recovery` | the guest password is shown once and never stored, logged or sent again; a second purchase is a new Order |
| E2E-25-02, 25-07, 25-08b | both | `@t25-T5`, `@t25-T6`, `@t25-ui`, `@recovery` | sign-in at checkout, merged cart, default address; one placement id across a refusal, leaving, a lost answer and a reload |
| E2E-25-08a | Chrome | `@t25-T6`, `@t25-ui`, `@recovery` | a changed resubmission after a lost answer shows the already-placed Order and empties the cart |
| E2E-25-09 | Chrome | `@t25-T6`, `@t25-ui`, `@outage` | failed fee read, one request for a double click, Try again resends the same Order |
| E2E-25-04b | Chrome | `@t25-T6`, `@t25-ui` | a reprice during checkout is refused; placing again uses the same id and the new price |
| E2E-25-03, 25-06 | Chrome | `@t25-T5`, `@t25-ui`, `@security` | Save address for a new address; Bengali and HTML-looking text stays text |

E2E-25-05 (closing account) is proved by `CheckoutIT#aClosingAccountIsRefusedANewOrderButReplaysAnEarlierOne` and `tests/CheckoutView.test.tsx`. E2E-25-13 (a staff account places an Order) is proved by `RouteAccessIT`, `CheckoutIT` and `tests/CheckoutView.test.tsx`.

## Owned by unit and backend IT

Not browser cases (the plan's 8.1 and 8.2 own them; the browser run would only repeat them):

| Behavior | Owner |
| --- | --- |
| 8 parallel identical requests → one `201`, seven `200`, one Order, verifier matches the one disclosed password | IT-2 `ConcurrentCheckoutIT` |
| Lost response and application restart → replay `200`, no password, no new rows | IT-3 `CheckoutIT` |
| Changed input under the same id → `409 PLACEMENT_CONFLICT`; another binding with G1's id → its own `201` Order and password; another Customer with K's id → own scope, never K's Tracking Number | IT-4 `CheckoutIT`, U-B5 |
| Price, Discount start/end, inactive, unknown, unpriced, tampered `expectedTotal` (−0.01), account lines ≠ cart → `CHECKOUT_CHANGED`; refused id then succeeds; Order rows unchanged after reprice, rename and deactivation of its Product | IT-5 `CheckoutIT` (rows after reprice, rename and deactivation: `OrderHistoryIT`), U-B8 |
| Closing via API, replay of an earlier Order while closing | IT-6 `CheckoutIT` |
| Saved-address snapshot; later address edit/delete leaves the Order; foreign `savedAddressId` → `404`; post-order save refused (full, limit); the page's account `404` state (book reloaded, default preselected, `errors.checkDetails`, id kept) | IT-7 `OrderHistoryIT` (snapshot), `CheckoutIT` (foreign id), `AddressBookIT` (full, limit), U-F9 |
| No binding cookie or no CSRF → `403`; every signed-in role allowed on the account route; revoked Bearer → `401`; malformed, oversized, unknown keys (`price`, `deliveryFee`, `zone`, `userId`), quantity and line bounds, other methods; log scan with `OutputCaptureExtension` | IT-8 `CheckoutSecurityIT`, `RouteAccessIT`, U-B2–U-B4, U-B22 |
| Changeset on an empty schema and as an upgrade; every CHECK and unique index | IT-9 `OrderMigrationIT`; no FK to `saved_addresses` stays proven by the whole-schema E2E-12-83 |
| R1: replay after 400 days still `200`, same Tracking Number, no `guestPassword`, one Order; deliberate new account purchase → second Order | R-1 `CheckoutIT` |
| Statement counts for 1 and 50 lines | P-1 `StaffOrderPerformanceIT` |

## Specs

The browser cases are in one spec, [`checkout.spec.ts`](tests/browser/checkout.spec.ts.md) (see [Browser cases](#browser-cases)).

**Other frontend tests:** the Vitest integration test `tests/checkout.integration.test.ts` runs in plain Node (no cookie jar), so it checks through the real client against the real API only what needs no cookie: the fee read; one account placement mapping through `placeAccountOrder` with a Bearer session (Customer registered and signed in as in `session.integration.test.ts`, cart filled as in the accountCart Node test (now `tests/checkout.integration.test.ts`)): `201` shape, then the same request → `200` replay without `guestPassword`; and the bounded error envelope (`401` without Bearer, `403` on the guest binding without CSRF). The guest binding and guest placement mapping stay with browser 01 and 11. Unit tests cover `checkoutSupport.ts`. As written (follow-up of 2026-12-06): the placement case needs a priced, active Product, which only staff routes create, so it grants an Admin with `grantRole` and is skipped when `MEDI_WISH_TEST_SCHEMA` is unset, like the Admin case of `accountRecovery.integration.test.ts`; the fee read and the `401`/`403` envelopes run against any API ([page](tests/checkout.integration.test.ts.md)).

The health probe is not extended; the `@smoke` case of `checkout.spec.ts` and the Vitest integration test are the sanity checks.

## Traceability

| AC | Browser | Unit / IT |
| --- | --- | --- |
| AC1 recipient required; saved or manual address; snapshots and fixed fee | 01, 02, 03, 04b, 06, 07 | U-B4, U-B6, IT-1, IT-7 |
| AC2 atomic identity, Order, total and intent; concurrent retries give one Order; changed input conflicts | 01, 02, 08, 09, 10 | IT-1, IT-2, IT-3, IT-4, IT-9 |
| AC3 one password, verifier only, no replay or rotation; secure guest binding | 01, 08, 10 | U-B11, U-B12, U-F11, IT-2, IT-3, IT-4, IT-8 |
| AC4 deliberate new purchase; inactive, quantity, stale or tampered total and closing account refused | 01, 04b | U-B2, U-B8, IT-5, IT-6, R-1 |
| AC5 configurable fee without a zone engine; post-order save within the cap | 01, 03, 09 | U-B18, U-F12, IT-7 |
| AC6 browser and real API | 01, 02, 07, 08, 11 | Vitest integration test (fee, account mapping, error envelope) |
| AC7 unit and story suites | 11, 12 | U-B1–U-B22, U-F1–U-F13, IT-8, IT-9, P-1 |
| AC8 generic catalog-item line reference with Product snapshots; no non-Product checkout | 01 | U-B9, IT-1, IT-9 |

| Required test | Cases |
| --- | --- |
| I1 | IT-2, IT-3; browser 08, 10 |
| Contract + acceptance | 01 (guest), 02 (account), Vitest integration test (account, errors), IT-1; important failure with reload/persistence: 08a (guest conflict), 08b (account: empty cart after reload, replay after refill), 10 (guest replay on **Try again**) |
| R1 | R-1 (cache expiry, account); 01 (guest deliberate new purchase) |
| Sanity | 11 (guest end to end), Vitest integration test (fee read, account placement) |
| Security/privacy, including credential display | 06, 10; IT-4, IT-8 |
| Concurrency/recovery | 04b, 08, 09; IT-2, IT-3, IT-5 |
| Migration | IT-9; E2E-12-83 rerun |
| Performance | P-1 |
| Accessibility/compatibility | 12, 02 (keyboard address choice), 03 (320 px prompt), Chrome and Edge for every browser case |
| UAT | T8 demo (plan section 1) of 01, 02, 03, 04, 05, 08 and 13 (a Moderator places an Order) with API and SQL output |

## Commands

**Loop (focused).** Run from the worktree with the 55433 cluster up. If 18115 or 3115 is in use, do not wait and do not stop the other process: uncomment the shift line (any free offset; `100` gives 18215/3215 and 3216–3218). No `testApi.ts` edit is needed.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
cd backend; .\mvnw.cmd -o -q -DskipTests package; cd ..\frontend
npx playwright test --project=chrome --grep "@t25"
npx playwright test --grep "@t25-T6"
npx playwright test --grep "@cross-(12|23|24)-25"
npx playwright test tests/browser/cart.spec.ts   # once T3 changes /cart
npx vitest run --project unit tests/cartCheckoutHelpers.test.ts
npx tsc --noEmit; npx eslint tests --max-warnings 0
```

Backend, with no API from the jar running:

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=Checkout*IT,ConcurrentCheckoutIT,OrderMigrationIT,AdminProfileSchemaGuardIT,AccountCartMigrationIT,CatalogVersionMigrationIT,AccountCartRegressionIT,AddressBookRegressionIT,UserProfileRegressionIT,AddressBookRestartIT"
```

Any API started by hand for `npm run test:integration` or `npm run probe` needs `$env:APP_CHECKOUT_DELIVERY_FEE='17.25'`, or it will not start.

**Before the story closes (both browsers, affected areas):**

```powershell
npx playwright test checkout cart accountCart addresses accountRecovery staffRoles privacy journey matrix
```

`accountRecovery` and `staffRoles` (Ticket 07 and Ticket 08, both edited on `dev` since this plan's first base) share the session, role and account-state paths that checkout reads.

**Once, after the merge into `dev`:**
- Backend: `.\mvnw.cmd -o verify` and `.\mvnw.cmd -o -Pcompatibility verify`.
- Frontend: `npm run verify`, then `npm run test:integration` and `npm run probe` against the test API, then the full `npx playwright test` on Chrome and Edge (about 1 h).
- Rerun any time-guarded spec outside its window.

## Verification

Static checks, 2026-12-06, base `2f35477` plus the uncommitted test changes, in `frontend/`: `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npx vitest run tests/testApi.test.ts tests/checkoutSupport.test.ts` 2 files, 89 passed; `npx playwright test --list --grep "@t25"` 30 tests in 5 files (15 per browser). The `has`-locator, `ready()` and radio-name locators were checked against a static HTML page on Chrome (throwaway script). The browser suite was not run: the red run is still to be recorded.

Final cumulative run, 2026-12-06 at `8e001a2` (the merge into `dev`): browser `@t25` 30 of 30 on Chrome and Edge inside the full run (1,788 passed, 14 opt-in skips); integration 15 files / 26 passed; probe up. Full commands and counts are in the Ticket 25 evidence `evidence/2026-12-06-final.md`. That run had no `checkout.integration.test.ts`; no red run of the browser specs was recorded.

Node integration test, green run, 2026-12-06 at `8e001a2` plus the uncommitted `tests/checkout.integration.test.ts` and its docs (branch `ticket-25-checkout-integration-test`), in `frontend/`: `npx tsc --noEmit` exit 0; `npx eslint tests/checkout.integration.test.ts --max-warnings 0` exit 0; with `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`, `TEST_DB_ADMIN=postgres` and `PSQL`, the harness command of `browser/testApi.ts` (own test API from `backend/target/medi-wish.jar` on 18115, fee `17.25`, run-owned `mw_browser_*` schema) ran `npm run test:integration`: **16 files, 28 passed, 0 skipped** (the earlier 15 files / 26 plus this file's 2), then `npm run probe`: `{"liveness":"up","readiness":"up"}`. The harness dropped its role and schema; no process was left running.

Record later runs here. Give each the revision, date, commands and counts, and keep environment blocks separate from failures.

## Open items

No open product questions remain for this plan. Tentative until T1 records them: the observed codes for other HTTP methods on the checkout routes (IT-8 owns them).

The plan accepted the fee-restart case (IT-3) and rejected a database-outage IT and a replay statement count; this plan depends on neither. Catalog changes after an Order are owned by IT-5.

## Review log

- Round 1, 2026-12-06: 21 findings (1 critical, 11 major, 9 minor); 21 accepted (finding 2 rows b and s superseded by the user's decision that only Customers place account Orders; finding 6's "remove form locked" superseded by the plan, which now locks the form, so 08a pins the locked state and the `PLACEMENT_CONFLICT` "already placed" path), 0 rejected. Cases renumbered: old 01+11 → 01, 03 → 02, 04+05 → 03, 13+14 → 04, 16 → 05, 17 → 06, 26 → 07, 07 → 08, 08B+20 → 09, 02 → 10, 25 → 11, 24 → 12; old 06, 08A, 09, 10, 12, 15, 18, 19, 21, 22, 23, 28 moved to unit/IT; old 27 → existing spec updates.
- Round 2, 2026-12-06: 11 E2E findings (1 critical, 5 major, 5 minor) plus implementation-review findings 3 and 4. Accepted: 1 (`APP_CHECKOUT_DELIVERY_FEE`), 2 (busy ports through `MEDI_WISH_TEST_PORT_SHIFT`, now on this base, so no `testApi.ts` edit), 3 (base `2f35477`, `025-orders`, case 05 visible outcome plus closing `/cart` link, `accountRecovery`/`staffRoles` in the pre-close run), 4 (rejected ITs dropped; catalog immutability added to 04b), 5 partly (plan 7.2 keeps the id on `CHECKOUT_CHANGED` in page, but not across a remount; same-id kept for 04b only), 6 (Node integration test scoped to fee, account mapping and errors), 8, 9, 10, 11, implementation 3 (same as 1). Superseded: 7 (the user reversed O10, so any signed-in User may order; staff `403` removed and replaced by E2E-25-13, a Moderator placing an Order, `@cross-08-25`). Implementation 4 (unknown-outcome id rules) is plan/unit scope (U-F8); no browser change. 0 rejected. Browser tests: 15.
- Round 3, 2026-12-06: 8 findings (5 major, 3 minor), checked against the harness at `2f35477` and the plan's round-3 E9 (five rules). Accepted: 1 (case 13 signs in with `signInStaff`, which expects `/staff`; `signInWithCart` expects `/account`), 2 (plan 7.1: no **Checkout** link on a closing `/cart`; case 05 asserts it absent and uses the link while `ACTIVE` as the control; Ticket 24 spec updates and the open item changed), 3 (stored record `{v, placementId, mode}`, one `storedPlacement` reader), 4 (row a asserts the same id across the `/cart` remount; supersedes round-2 item 5's "not across a remount"), 5 (`illustrativeDeliveryFee` defined in leaf `testApi.ts`, re-exported by `checkoutSupport.ts`; avoids the `testApi → checkoutSupport → cartSupport → testApi` cycle), 6 (catalog-change immutability owned by IT-5; 04b tail dropped), 7 (`loseCheckoutAnswer` passes `401` through; 08b asserts the final non-`401` answer). Partly accepted: 8 (whether Playwright `fill` honors `maxlength` was not verified, but the case now names the input method: `fill` to the maximum, `pressSequentially` for the extra character and invalid mobiles). Plan E9 round 3 folded into 08b: an account reload after a lost answer keeps the stored account id through session restore (rule 1) and an identical resubmission replays the same Order; the reload shows an empty, unlocked form (rule 5), not a locked **Try again**. Account **Try again** and the frozen in-flight view (rule 4) move to unit. 0 rejected. Browser tests: 15.
- Round 4, 2026-12-06: 4 findings (1 critical, 1 major, 2 minor) and 4 cuts, checked against the harness at `2f35477` and the plan's round-4 7.2/7.3. Accepted: 1 (critical; the committed account Order empties the cart, so 08b's reload shows the empty cart and `ready()` would time out: 08b now asserts the empty cart, the kept id and no restore write, then refills through `accountCartApi`, replays `200` and keeps the re-seeded lines with **View cart**, matching the plan's corrected 7.2 rule that only the creating transaction empties the cart), 2 (no browser case reached a guest `200` replay through the real binding cookie; case 10's second Order now loses its answer and replays on **Try again**; 08 footnote corrected), 3 (`cartOutage`, `cartSmoke` added to the loop and pre-close run; E2E-23-06 is the guard that Delivery/Total show only with the items total), 4 (case 05 preconditions and `finally` restore; 08a starts `watchStorageWrites` before navigation). Cuts accepted: C1 (04a API pre-step, IT-5), C2 (06 keeps one invalid mobile; other forms and lengths are U-F6/U-B4/IT-8), C3 (07 sign-out, Ticket 24), C4 (Copy pressed only in 10; 12 checks size and Tab reach). Implementation finding 1: the `testApi.ts` fee variable, its `testApi.test.ts` expectation and mirrors land with the backend `DeliveryFee` in T2. Plan's new account `404` state recorded as U-F9/IT-7. 0 rejected. Browser tests: 15.
- Round 5, 2026-12-06: 2 minor findings, no critical or major; checked against the harness at `2f35477` and the plan's 7.3 and section 12. Accepted: 1 (R-4 compares the Order table counts before and after the guest journey, delta 0, like `cartTableCounts()` at `cartRegression.spec.ts:138,165`; an absolute 0 fails in the shared run schema once `addresses.spec.ts` or the first browser project has placed Orders), 2 (case 10 now leaves the password view through **Continue shopping** → Back straight after **Copy**, so line 76's in-app leave and history return runs with a secret in state; the lost-answer replay follows as Order 2, then the reload check; the synthetic `pagehide` step is dropped and left to U-F11, which already owns it). Plan round-5 alignment: 08a asserts the new guest-conflict line `checkout.cartEmptied` (plan 7.3); the plan's **View cart** signal (a new account-cart object with lines) matches 08b unchanged. 0 rejected. Browser tests: 15. Status: reviewed (5 rounds), ready for test implementation.
- Round 6 (written tests), 2026-12-06: two reviews of the uncommitted specs. Fixed: Copy and alert `has` locators built from `page` (a `main`-rooted inner locator never matches); `placementIds()` reads every attempt, `401` included, so 02 and 08b prove one id across the refresh; 10 samples `history.state`, the URL and live storage on the password entry, after leaving, after Back and at the end, and scans other cookies; 08a checks stored values under any key, not key names; Ticket 24 R-1 waits for the reload's account cart read and the empty state; 09 asserts the `/cart` Delivery row without the fee and **Try again** beside the alert; `ready()` takes the first visible radio or Name field; radios matched by address line; 04b asserts the typed fields stay after `CHECKOUT_CHANGED`; locked fields `disabled`; unused `orderTableFingerprints` removed. Pinned by the plan amendment to match the tests: radio name `{label} · {addressLine}`, `checkout.placing` "Placing order…", `AddressDialog` field-error pattern, locked state, Tracking Number in one `<code>`, `.totals`/`.secret-value`, "Sign in" link text, browser fee read, `/cart` Checkout hidden while the fee loads or failed. Not pinned: the `/cart` Delivery failure line text (asserted loosely). Matrix limit recorded above. Browser tests: 15.
