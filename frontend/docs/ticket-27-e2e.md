# Ticket 27 E2E development contract

Choose online checkout and open one authorized Payment Attempt, branch `ticket-27-online-payment-start`. **Status (2026-12-08): frontend specs, helpers, gateway stub and N-27-01 written test-first; feature code not written; no browser case run.** Cases, tags and expected results follow `27-e2e-test-plan.md`; behavior follows `27-implementation-plan.md`, which wins on conflict.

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
