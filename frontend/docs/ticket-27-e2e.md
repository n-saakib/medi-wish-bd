# Ticket 27 E2E development contract

Choose online checkout and open one authorized Payment Attempt, branch `ticket-27-online-payment-start`. **Status (2026-12-09): feature implemented; every E2E-27 case and N-27-01 run and passed on Chrome and Edge (focused run at `8a936ee`, 2026-12-08, and after the Ticket 44 merge at `05c1e2e`, 2026-12-09; see the verification record).** Cases, tags and expected results follow `27-e2e-test-plan.md`; behavior follows `27-implementation-plan.md`, which wins on conflict.

## Contract under test

| Item | Value |
| --- | --- |
| Method choice | `/checkout` radio group `name="checkout-payment"`: Cash on Delivery or **Pay online** (description "bKash, Nagad, Rocket, card"); placement body `paymentMethod` `COD` or `ONLINE` |
| Initiation | guest `POST /api/checkout/guest-orders/payment-attempts` (binding cookie + CSRF); account `POST /api/user/me/orders/payment-attempts` (Bearer); body exactly `{trackingNumber, attemptKey, expectedAmount}` |
| Answers | `201` new, `200` replay: `{attempt: {state: OPEN \| VERIFYING, amount, currency: BDT, gatewayUrl (OPEN only)}, replayed}`; no reference or id |
| Errors | `409 PAYMENT_CONFLICT`, `PAYMENT_IN_PROGRESS`, `PAYMENT_CHANGED`; `503 PAYMENT_UNAVAILABLE`; `404`, `403`, `401` bounded envelopes |
| Table | `payment_attempts` states `INITIATING`, `OPEN`, `UNKNOWN`, `NOT_OPENED` |
| Gateway | [Node stub](tests/browser/paymentGatewayStub.ts.md) on 3119 (shifted), started by [`testApi.ts`](tests/browser/testApi.ts.md) before the jar; provider timeout `PT2S` |

## Files

Specs (each in `tests/browser/`, tagged `@t27` plus one task tag): [`onlineCheckoutPages`](tests/browser/onlineCheckoutPages.spec.ts.md) E2E-27-01, 02 (`@t27-T5`); [`onlineCheckoutRecovery`](tests/browser/onlineCheckoutRecovery.spec.ts.md) 03, 04 (`@t27-T5`); [`onlineCheckoutRegression`](tests/browser/onlineCheckoutRegression.spec.ts.md) 05, 06 (`@t27-T6`); [`onlineCheckoutSecurity`](tests/browser/onlineCheckoutSecurity.spec.ts.md) 07 (`@t27-T6`); [`onlineCheckoutA11y`](tests/browser/onlineCheckoutA11y.spec.ts.md) 08a, 08b (`@t27-T7`); [`onlineCheckoutCrossStory`](tests/browser/onlineCheckoutCrossStory.spec.ts.md) 09, 10 (`@t27-T5`). Helpers: [`paymentSupport.ts`](tests/browser/paymentSupport.ts.md), [`paymentGatewayStub.ts`](tests/browser/paymentGatewayStub.ts.md). Integration: [N-27-01](tests/onlineCheckout.integration.test.ts.md). Changed helpers: [`checkoutSupport.ts`](tests/browser/checkoutSupport.ts.md), [`staffOrdersSupport.ts`](tests/browser/staffOrdersSupport.ts.md), [`orderHistorySupport.ts`](tests/browser/orderHistorySupport.ts.md), [`guestTrackingSupport.ts`](tests/browser/guestTrackingSupport.ts.md), [`testApi.ts`](tests/browser/testApi.ts.md).

## Commands

- Gates: `npm run test:browser -- --grep @t27-T5`, then `@t27-T6`, `@t27-T7`; whole ticket `--grep @t27`. Sanity subset: E2E-27-01, N-27-01 and `npm run probe`.
- One browser run at a time; if 18115, 3115 or 3119 is busy set `MEDI_WISH_TEST_PORT_SHIFT` (all ports move together).
- N-27-01: the harness command in [`testApi.ts`](tests/browser/testApi.ts.md#running-the-other-live-checks).

## Open points

- The Ticket 25 specs that assert the static "Cash on Delivery" text were left unchanged; they move to asserting the checked COD radio with T3, when the radio exists.
- The verifying notice's role and heading level are recorded by E2E-27-08b (with the focused element), not asserted, until T3 fixes the markup; 08b asserts only that the notice holds a heading.
- N-27-01 loads `startAccountPayment` through a cast and casts the `ONLINE` body, because `src/lib/checkout.ts` has neither yet; drop the casts with T3.

## Verification record

2026-12-08, working tree over `cc966e0`: `npm run typecheck` and `npx eslint tests` clean; focused units (`checkoutSupport`, `staffOrdersSupport`, `orderHistorySupport`, `guestTrackingSupport`, `paymentSupport`, `paymentGatewayStub`, `testApi`) 209 passed with `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433`; `npx playwright test onlineCheckout --list` collects 24 tests in 6 files (12 per channel). No E2E-27 case and not N-27-01 has been run: the feature does not exist.

2026-12-08, review fixes on the same tree: `testApi.ts` imports `./paymentGatewayStub.ts` so plain Node can import it again (the N-27-01 harness command); the notice locator's `has` filters start from `page` (a `main`-rooted one never matched); `noticeHasFocus` accepts focus on an outer wrapper or the title; 08b reaches the link and **Check again** by Tab or Shift+Tab and checks the amber ring; "no gateway call" is counted per recipient; counts and booleans replace array and password comparisons. `npm run typecheck` and `npm run lint` clean; `npm run test:unit` 96 files, 2349 passed with `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433` (six older units in `checkoutSupport`, `orderHistorySupport` and `staffOrdersSupport` need those variables); a plain Node import of `tests/browser/testApi.ts` succeeds; `--list` still collects 24 tests in 6 files.

**Focused run (2026-12-08, `dd45300`, fixes in `8a936ee`).** Backend ITs 30 run (Payment start, `PaymentAttemptMigrationIT`, `UserProfileIT`) and 132 run (checkout, guest and history, staff Order and notification classes), 0 failed. `npm run test:unit` 97 files, 2411 passed. Playwright (Chrome and Edge, the plan's section 11 line): 568 tests, 556 passed, 8 skipped (demo specs) and 4 failed, all test bugs fixed in `8a936ee` (E2E-27-07 read the binding cookie at the wrong path; E2E-34-16 expected `PLACED` where replay now returns the stored `CONFIRMED`); the two corrected specs then passed 18 of 18. Node: 21 files, 36 passed (N-27-01 included) after the Ticket 07 `accountRecovery` journey got a 30 s timeout; probe up. Full record in `27-e2e-test-plan.md` section 11.

**In-app browser check (2026-12-08, `8a936ee`).** UAT-27-01 in the desktop app's browser against `next start`, the jar and the gateway stub: guest flow pass (method choice, Pay online, unavailable and verifying states, gateway hand-off, back navigation, 375 px), account placement view pass. The in-app browser dropped the `MW_REFRESH` cookie, so the account Pay press after token expiry was verified in real Chrome instead (401, refresh 200, `payment-attempts` 201, gateway page). Evidence: `evidence/2026-12-08-in-app-browser.md` in the Ticket 27 ticket-drafts folder.

**After merging `dev` (Ticket 44), 2026-12-08/09, merge `0c66bd6`, fix `05c1e2e`.** Backend `mvnw -o -q test` 154 classes, 1676 passed. ITs `Payment*IT,PaymentAttemptMigrationIT,GuestOrderSearch*IT,UserProfileIT,StaffOrder*IT,Checkout*IT,ConfigurationIT,OrderMigrationIT,OrderConfirmationMigrationIT`: 28 classes, 127 run, 2 failed, both Ticket 44 checks that predate Ticket 27 (the `guest-orders` route inventory lacked `POST /api/checkout/guest-orders/payment-attempts`; the 044 upgrade counted the 027 indexes that now run after it). Fixed in `05c1e2e`; those two classes plus `PaymentAttemptMigrationIT` reran 7 of 7. `npm run typecheck` and `npm run lint` clean; `npm run test:unit` 100 files, 2480 passed. Playwright `onlineCheckout guestOrders staffOrders checkout` (Chrome and Edge, jar rebuilt at `05c1e2e`): 118 tests, 111 passed, 5 skipped (E2E-44-30 and E2E-34-30 demos on both channels, E2E-34-06's Chrome-only case on Edge), 2 failed: E2E-25-01's Ticket 16 date guard refuses to run in 17:55–18:05 UTC (environment block, not a failure); rerun after 18:05 UTC 2 of 2 passed. Node `test:integration` 22 files, 38 passed (N-27-01 and N-44-01 included), probe `{"liveness":"up","readiness":"up"}`. Ports 18115/3115/3119 were free (no shift); cluster 55433, throwaway role dropped, no `mw_%` role or schema left.
