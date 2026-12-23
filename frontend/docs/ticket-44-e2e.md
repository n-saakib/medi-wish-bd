# Ticket 44 E2E test plan

Find all guest Orders by mobile and Tracking Number, branch `ticket-44-guest-order-lookup` cut from `dev` at `cc966e0` (Tickets 25, 26, 30, 33 and 34 merged). **Status: specs written test-first 2026-12-08, not run against a server (the feature does not exist yet). Plan review loop ended after two rounds without significant findings.**

Sources: story `44-guest-support-lookup.md` (AC1–AC6, U1, I1, R1, the required-test table, cumulative checkpoint), sub-tickets 44.T1–T8, `TESTING.md`, `WORKFLOW.md`, `spec.md` "Staff-assisted guest recovery", `DECISIONS.md` Q37, ADR-0030, design `staff-guest-orders.html`.

## Contract source

The implementation plan `44-implementation-plan.md` (ticket-drafts folder) is the contract; on any conflict it wins and this page is updated.

| Item | Contract (plan section) |
| --- | --- |
| Page | `/staff/guest-orders`, reached from a **Guest orders** link on `/staff` after **Orders** (§5 T3) |
| API | `POST /api/staff/guest-orders/search`, `hasRole("MODERATOR")`, Bearer, no CSRF (D1, D2) |
| Body | `{"mobile"?, "trackingNumber"?, "page"?}`; explicit `null` for `mobile`/`trackingNumber` means no filter; other keys, blank filters, non-string types, raw values over 32 characters or a bad page → `400 INVALID_REQUEST` (D3) |
| Normalization | Mobile accepted forms: `01711000000`, `+8801711000000`, `880 1711-000000`, `+880 1711-000000`, `+88 01711-000000`; spaces and `-` removed, `+` only first, `.` and `()` refused; `+880`/`880` + 10 digits → `0…`; then 11 digits. Tracking Number: trimmed and upper-cased, `MW-XXXX-XXXX` (D4, D5) |
| Result | Guest Orders only, newest first, 20 per page; item keys exactly `id`, `trackingNumber`, `placedAt`, `recipientName`, `mobile`, `status`, `total` (D6–D8) |
| State | Filters and page live in component state; a reload shows the unfiltered page 1; no filter value in the page URL (D11) |
| Validation | Client checks D4/D5 before sending; an invalid field shows an inline error, takes focus and sends nothing (D12). Inputs use `autoComplete="off"` |
| Errors | Anonymous `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer`; wrong role `403 ACCESS_DENIED` (`SecurityConfiguration`, `ApiError`). Authorization runs before the body limit: a refused actor with an oversized body gets 401/403, not the body-limit `400` |
| Demotion | After demotion the old token answers `401`; a fresh sign-in as the demoted user answers `403 ACCESS_DENIED` |
| Pager | The pager uses the last applied filters; **Filter** and **Clear** reset to page 0; **Clear** empties inputs and errors and shows the unfiltered page |
| Client reuse | The client reuses `normalizeTrackingNumber` (`src/lib/guestTracking.ts`) and `isMobile` (`src/lib/identifiers.ts`) |
| Accepted limitation | Returning from the detail to `/staff/orders` loses the filter; not tested |
| Indexes | One new index `ix_orders_guest_mobile`; migration checks stay in backend IT |
| Detail | A Tracking Number opens the Ticket 34 detail `/staff/orders/{id}` |
| Out of scope | Verify and regenerate password (Ticket 45) |

## Environment and ports

As for [Ticket 34](ticket-34-e2e.md#environment-and-ports): cluster 55433, test API 18115 and site 3115 started by `testApi.ts`, `$env:MEDI_WISH_TEST_PORT_SHIFT` for the run only when a port is busy, never stop another worktree's process, never run `npm run verify` alongside Playwright. Rebuild the fat jar with `mvnw -o -q -DskipTests package` after any IT run with `-Dspring-boot.repackage.skip=true`.

## Test data and isolation

- All data is synthetic. Orders are placed through the API helpers `placeGuestOrderThroughApi` and `placeAccountOrderThroughApi` (`checkoutSupport.ts`), which run the real checkout; slow multi-Order cases set `test.setTimeout`. Account Orders are placed by a registered Customer; staff get their role through `grantRole` and sign in with a password.
- **The guest list is global** across the serial run. Every case gives its own Orders a **fresh unique mobile** (`syntheticMobile()` from `profileSupport.ts`, `018` + 8 random digits, reused rather than re-implemented) and asserts exact sets only under that mobile filter. Unfiltered views are asserted only by "contains my newest Order on page 1" (newest first) or by API-read comparison, never by absolute counts.

## Fixtures and helpers

New `tests/browser/guestOrdersSupport.ts`, with a unit test `tests/guestOrdersSupport.test.ts`:
- `guestOrderRoutes` (page, API path);
- `guestItemKeys` and `forbiddenGuestKeys` (`guestBindingHash`, `guestPasswordVerifier`, `placementId`, `requestFingerprint`, `email`, `username`, `customerUserId`, `addresses`);
- `searchGuestOrders(request, token, body)`;
- `expectGuestPage(body, {page})`;
- `formatMobile(m)`: from the 11-digit value, `+880 ` + digits 2–5 + `-` + the rest (`01711000000` → `+880 1711-000000`);
- `placeGuestOrder(playwright, product, mobile)` and `placeAccountOrder(api, customer, product, mobile)` (thin wrappers over `placeGuestOrderThroughApi` / `placeAccountOrderThroughApi`; both take one shared seeded product and build the recipient with `syntheticRecipient({ mobile })`);
- `staffDetailVersion(session, id)`: reads `staffOrdersApi(...).detail` for the `version` that `confirm` needs;
- `guestOrdersCopy` (headings, notes, empty, inline errors).

Reuse: `checkoutSupport.ts` (`orderIdOf`, `syntheticRecipient`), `cartSupport.ts` (`seedCartProduct`, once per file as an Admin actor from `actors('admin')`), `catalogSupport.ts` (`actors`; Customer K comes from `syntheticCustomer` plus a registration, the Moderator and DeliveryPerson from `grantRole`), `staffOrdersSupport.ts` (`expectStaffJson`, `expectStaffError`, `signInFor`, `staffOrdersApi(...).confirm`), `accountRecoverySupport.ts` (`holdNext(page, match)`; the one in `staffRoles.spec.ts` is local), `testApi.ts` (`grantRole`, `apiLogPath`), `profileSupport.ts` (`syntheticMobile`), `guestTrackingSupport.ts` (guest password from the placed page).

## Tags

`@t44` on every case, plus `@t44-T5`, `@t44-T6`, `@t44-T7` or `@t44-T8` by task. Cross-story cases carry `@cross-NN-44` explicitly. Extra tags follow `accountOrdersRegression.spec.ts` / `accountOrdersSmoke.spec.ts` / `staffOrdersA11y.spec.ts`: E2E-44-10 `@regression @security`, E2E-44-11 `@security`, E2E-44-20 `@smoke`, E2E-44-21 `@a11y @compat`.

## Spec files

| File | Cases |
| --- | --- |
| `guestOrdersApi.spec.ts` | E2E-44-02, API halves of 03, 11, 12 |
| `guestOrdersPages.spec.ts` | E2E-44-01, 03, 04 |
| `guestOrdersRegression.spec.ts` | E2E-44-10, 11, 12, 13, 14 |
| `guestOrdersSmoke.spec.ts` | E2E-44-20 (Chrome and Edge, both projects by default) |
| `guestOrdersA11y.spec.ts` | E2E-44-21 |
| `guestOrdersDemo.spec.ts` | E2E-44-30 |

## Browser and API cases

### T5: integration and contract

#### E2E-44-01 Staff list and filter guest Orders by mobile, Tracking Number and both
Preconditions: mobile M; guest G1 (M), then guest G2 (M), then account A (Customer K, delivery mobile M), and guest G3 with mobile M2, all placed by the API helpers. Orders share one seeded product, and G3 is placed last. G2 is then confirmed through the Ticket 34 API (`orderIdOf`, `staffOrdersApi.detail` for the version, then `confirm`, as the Moderator). Steps (Moderator, browser): open `/staff` → **Guest orders**; the unfiltered page 1 (serial run) has G3 as its first row and no A; the two fixed notes from `guestOrdersCopy` are shown. Type M as `+880 1711-…` form → **Filter**: exactly G2, G1 in that order with recipient, `+880` mobile, G2 "Confirmed", G1 "Placed", and total. Type G1's Tracking Number in lower case alone → exactly G1. Both M and G3's Tracking Number → "No guest orders match." **Clear** → inputs and errors empty and the unfiltered page 1 again; the pager uses the last applied filters (**Filter** and **Clear** reset to page 0). Expected: each UI table equals the API answer for the same filter, read just before. Layer: browser + API.

#### E2E-44-02 API contract and projection
As Admin over the real API: `{}`, `{mobile}`, `{trackingNumber}`, both. Keys are exactly the item keys and `{items,page,size,totalItems}`, `size` 20, money has 2 decimals, `placedAt` ISO instant. No forbidden key or `$argon2id` anywhere in the response text. `Cache-Control: no-store`. Account A's Tracking Number alone → `200` empty with `totalItems` 0. Layer: API.

#### E2E-44-03 Pagination
22 guest Orders under one fresh mobile, placed by `placeGuestOrderThroughApi` with `test.setTimeout` raised. Page 0 has 20, page 1 has 2 (newest first across pages), page 9 is empty with `totalItems` 22 (API only; the UI has no page 9). In the browser: **Next** shows "Showing 21–22 of 22", **Previous** returns, and focus stays on a pager button (`usePagerFocus`; the `pagerFocused` poll of `staffOrdersPages.spec.ts`). Layer: browser + API.

#### E2E-44-04 Detail link shows order-level contents and contact
From a filtered row, the Tracking Number opens `/staff/orders/{G1.id}`, with G1's lines, totals, recipient, mobile and address, and type "Guest". No password or verifier is shown, and neither the list nor the detail has a profile or address-book link. Reloading the detail keeps the same content. Layer: browser.

### T6: regression, security and recovery

#### E2E-44-10 R1: no public or customer phone lookup, no combined history
Anonymous and Customer calls to `POST /api/staff/guest-orders/search` answer `401 AUTHENTICATION_REQUIRED` (with `WWW-Authenticate: Bearer`) and `403 ACCESS_DENIED`. In the browser, an anonymous visitor and a Customer opening `/staff/guest-orders` see no list (sign-in and access-denied, as for `/staff/orders`). Public guest tracking with G1's Tracking Number and a wrong password stays refused (Ticket 30 bound), and there is no route that accepts a mobile alone. Customer K's **My orders** lists only A, never G1 or G2, though the mobile matches. Tags `@cross-30-44` and `@cross-33-44`. Layer: API + browser.

#### E2E-44-11 Wrong actors and a revoked staff session
DeliveryPerson gets `403`, and `/staff/guest-orders` shows no list. A fresh `grantRole` Moderator signed in on the page is demoted to Customer by an Admin (Ticket 08 role change; sign-out precedent E2E-08-30): the next **Filter** gets `401` and the page shows the sign-in page or no list. The old token answers `401`, and a fresh sign-in as the demoted user answers `403 ACCESS_DENIED`. Tag `@cross-08-44`. Layer: API + browser.

#### E2E-44-12 Invalid and oversized input
API: unknown key, `page` −1 / `"1"` / 1.5, `mobile` `"0171"`, `"০১৭১১০০০০০০"`, 33 characters, `"  "`, `trackingNumber` `"MW-IIII-0000"`, `mobile` forms with `.` or `()` or a later `+`, explicit `null` for both filters (`200`, same as `{}`), non-string `mobile`/`trackingNumber` (number, array, object → `400`), non-JSON content type (`415`), a body over the limit with a staff token (bounded `400 INVALID_REQUEST`, from the shared body-limit filter as for Ticket 34 confirm): each error is bounded with no echoed value. Auth before limit: the same oversized body from an anonymous caller and from a Customer gets `401` and `403`, not `400`. Browser: an invalid mobile, and an invalid Tracking Number (`MW-IIII-0000`), each show the inline error under the field with focus on it and send no request (checked with a request listener). The inputs carry `autoComplete="off"`. Layer: API + browser.

#### E2E-44-13 Private data stays out of URLs, titles, storage, console and logs
Console and storage listeners are registered before navigation. After filtering by M and G1's Tracking Number, the page URL, document title, `localStorage`, `sessionStorage` and console hold neither M nor the Tracking Number. The shared API log (`apiLogPath`, read from an offset taken before the case) contains neither this case's unique mobile nor its Tracking Number, with a positive control so the grep is not vacuous (wait for a known later log line at the new offset, then grep); the Next server log is out of scope. After a reload the page shows the unfiltered list with empty inputs. Layer: browser.

#### E2E-44-14 Load failure and Try again
The shared API is never stopped. `route.abort` on the search shows the alert with **Try again**; after the route is removed, **Try again** repeats the same filter and shows the right rows. Last answer wins: `holdNext` is installed after the initial unfiltered load and holds the first search, a second **Filter** with a different mobile is answered, the first is released only after the second answer rendered, and the page shows only the second's rows. After the abort, `page.unroute` removes the route. Layer: browser.

### T7: sanity, accessibility and layout

#### E2E-44-20 Smoke (sanity)
One guest Order with a fresh mobile. A Moderator signs in → **Guest orders** → filters by the mobile → sees exactly that Order → opens it. Then an anonymous API search answers `401`. Runs on both projects (Chrome and Edge) by default. Layer: browser + API.

#### E2E-44-21 Keyboard, labels and layouts
Keyboard only: tab to Checkout mobile, Tracking Number, **Filter**, **Clear**, the row links and the pager. Inputs have visible labels, and the inline error is linked by `aria-describedby`. The results count is announced (`aria-live`). At 375 px the table scrolls inside its wrapper with no page-level horizontal scroll; at 1280 px everything is in one view. Layer: browser.

#### E2E-44-30 UAT demo
Tag `@t44-T8`; follows `staffOrdersDemo.spec.ts` (`test.setTimeout(600_000)`, `MEDI_WISH_DEMO_DIR` outside the repository, `steps.txt` per browser project with the revision and fixed-phrase PASS lines, never a Tracking Number, mobile or password): place guest and account Orders under one fresh mobile, filter by mobile in a formatted form, by Tracking Number, and both, open a detail, and show the refused Customer. Layer: browser + API.

## Node integration test

N-44-01 the staffGuestOrders Node test (now `tests/guestOrders.integration.test.ts`) (vitest `integration` project, under `startTestApi`) checks `searchGuestOrders` from `src/lib/staffGuestOrders.ts` against the real API: a filtered success projects, and an invalid filter maps to the bounded error key.

## Owned by unit and backend IT

The normalization matrix, the strict body parsing, the statement count and performance (asserted on the repository, not by browser timing), the migration (`ix_orders_guest_mobile` and upgrade from `034`: a Liquibase and catalog check, not observable in the browser) and the log check of plan C10 are in `GuestOrderSearchRequestsTest`, `GuestOrderSearchSecurityTest` and `GuestOrderSearchIT` (plan §6–7), not repeated here.

## Cross-story cumulative cases

| Tag | Stories | Shared contract | Case |
| --- | --- | --- | --- |
| `@cross-25-44` | 25 checkout | Guest and account Orders created by the real checkout (`placeGuestOrderThroughApi`, `placeAccountOrderThroughApi`) | E2E-44-01 |
| `@cross-30-44` | 30 guest tracking | Public lookup still needs Tracking Number + password | E2E-44-10 |
| `@cross-33-44` | 33 account history | A matching mobile never joins histories | E2E-44-10 |
| `@cross-34-44` | 34 staff Orders | Detail link; Confirmed status shown in the list | E2E-44-04, E2E-44-01 (G2 confirmed through the Ticket 34 API first) |
| `@cross-08-44` | 08 staff roles | Demotion revokes access | E2E-44-11 |

## Existing specs affected

- **Edit:** `staffRoles.spec.ts` E2E-08-29 also asserts **Guest orders** for Admin and Moderator, keeps `expectOrdersLinkFirst` (Orders stays first), and gains the tag `@cross-08-44`. Unit tests for `StaffHome` add the link.
- **Rerun unchanged as focused guards:** `@t34`, `@t30`, `@t33`, `staffRoles`.

## Sanity

The sanity subset is **E2E-44-20** (Chrome and Edge), **N-44-01** and `npm run probe` against the test API. It is the post-merge check on `dev`.

## Commands

From the worktree's `frontend`, with cluster 55433 up and the fat jar built.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t44"
npx playwright test --grep "@cross-(08|25|30|33|34)-44"
npx playwright test --grep "E2E-44-20"                         # sanity
npx vitest run --project unit tests/guestOrdersSupport.test.ts
```

Before the story closes, run on Chrome and Edge: `@t44`, `@t34`, `@t30`, `staffRoles`, the backend focused tests named by the plan, `npm run verify` and N-44-01. After the merge into `dev`, run only the Sanity set.

## Verification

Written test-first on 2026-12-08 (`002e77c`): `tests/guestOrdersSupport.test.ts` 15 passed, eslint clean, `tsc` short only the then-missing `src/lib/staffGuestOrders.ts`.

**Focused story-close run, 2026-12-08, `1f9c9eb`–`4acad05`.** Native Windows, cluster 55433 (UTF8), jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`, ports 18115/3115 free (no port shift), `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set. Playwright and `npm run verify` never ran together.

| Command (from `frontend` unless noted) | Result |
| --- | --- |
| Backend unit: `.\mvnw.cmd -o -q test "-Dtest=GuestOrderSearch*Test,StaffOrderSecurityTest,NotificationStatusSecurityTest"` | `GuestOrderSearch{Requests,Service,Views,Security}Test` 17 and `StaffOrderSecurityTest` 4 passed |
| Backend IT, throwaway `TEST_DB_*` role (dropped, no role or schema left): `.\mvnw.cmd -o verify "-Dtest=NoSuchTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=GuestOrderSearch*IT,StaffOrderIT,StaffOrderAccessIT,StaffOrderPerformanceIT,OrderHistoryIT" "-Dspring-boot.repackage.skip=true"` | 33 run, 1 failed: the C11 route inventory missed the existing `POST /api/checkout/guest-orders` (test bug, fixed `1f9c9eb`); `GuestOrderSearchRegressionIT` rerun 2 passed |
| `npm run verify` | lint, typecheck, 97 unit files / 2,371 tests passed; the build first stopped on Turbopack refusing the worktree's `node_modules` junction (environment block), then passed after a local `npm ci` |
| `npx playwright test --grep "@t44"` (Chrome and Edge) | 26 passed, 2 skipped (E2E-44-30 without `MEDI_WISH_DEMO_DIR`), 2 failed: E2E-44-12 counted the **Clear** reload as a request (test bug, fixed `4acad05`); E2E-44-12 rerun 4 passed |
| `npx playwright test --grep "@cross-(08\|25\|30\|33\|34)-44"` | 18 passed |
| `npx playwright test --grep "@t34\|@t30"` | 59 passed, 5 skipped (demo cases, Chrome-only cases on Edge) |
| `npx playwright test tests/browser/staffRoles.spec.ts` | 48 passed |
| `npx playwright test --grep "@t33"` | 20 passed, 2 skipped (E2E-33-30 demo without `MEDI_WISH_DEMO_DIR`) |
| E2E-44-30 with `MEDI_WISH_DEMO_DIR` outside the repository | 2 passed; `steps.txt` 8 PASS lines per browser at `4acad05` |
| N-44-01 and `npm run probe` under `startTestApi` (`MEDI_WISH_API_URL` set) | 1 file, 2 passed, 0 skipped; liveness and readiness `up` |
| In-app browser walk-through (synthetic data on the test API and `next start`, 3115) | Moderator: `/staff` links **Guest orders**; the unfiltered list shows both notes and 23 guest Orders (the account Order under the shared mobile is absent); `+880 1871-404033` finds exactly its two guest Orders newest first; the account Order's Tracking Number finds "No guest orders match."; a lower-case guest Tracking Number finds 1; `0171` shows the inline error with focus, `aria-invalid` and `aria-describedby`; **Next** shows "Showing 21–23 of 23" with focus kept on the pager; a row opens the Ticket 34 detail; the URL never carries a filter and storage stays empty; 375 px has no page overflow, full-width fields and 44 px targets. Customer: `/staff/guest-orders` returns to `/account` |

**Post-merge sanity on `dev` (2026-12-08, merge `6f4b73e`, jar rebuilt with `mvnw -o -q -DskipTests package`).** `npx playwright test --grep "E2E-44-20"`: 2 passed (Chrome 4.7 s, Edge 3.5 s). With an API started through `startTestApi` (throwaway 55433 schema, `MEDI_WISH_API_URL` set): the staffGuestOrders Node test (now `tests/guestOrders.integration.test.ts`) 2 passed (ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`. The API was stopped and its role, schema and folders removed (no `mw_%` role left).

## Deviations while writing the specs

- Each browser test seeds its own Category and Product (`seedGuestOrdersProduct`) instead of once per file, because the `actors` fixture is test-scoped.
- The small private checks `isObject`, `keysDeep` and `expectKeys` are duplicated in `guestOrdersSupport.ts` rather than exported from `staffOrdersSupport.ts`, to leave that file and its page unchanged.
- E2E-44-03 places 22 guest Orders in both its API and browser halves (`test.setTimeout` 420 s) and E2E-44-21 places 21; the global list means every exact-set assertion is made under a fresh mobile filter.
- E2E-44-13 keeps its positive controls: recorded search calls, titles read and the sign-out status line in the API log slice.
- N-44-01 assumes the client signature `searchGuestOrders(session, { mobile?, trackingNumber? }, page)` with normalized filters, resolving to the page and rejecting with `ApiError { code: 'INVALID_REQUEST', status: 400 }`; adjust the test if T3 differs.
- The copy beyond the fixed strings (the inline errors **Enter a valid mobile number.** and **Enter a valid Tracking Number.**, **Try again**, the column names) is defined once in `guestOrdersCopy`.
- E2E-44-20 places one guest Order (the plan's "exactly that Order") and opens its row; E2E-44-13 asserts the reload's request body carries no filter and page 0, not the absence of the newest Order; the demo's step 8 also signs a Customer in through the form and expects `/account` for `/staff/guest-orders` (the precedent of `staffRoles.spec.ts`); the oversized-body case asserts the bounded `400 INVALID_REQUEST` envelope: the shared body-limit filter answers `400`, not `413` (corrected 2026-12-08 against `AuthRequestBodyLimitFilter`).
