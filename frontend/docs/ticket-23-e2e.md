# Ticket 23 E2E development contract

Guest cart from home, search and Product details, branch `ticket-23-guest-cart` based on `70521c5`. The browser tests were written first (T1) and ran red; the backend quote (T2, T4) and the browser flow (T3) are implemented. Merge, push and deployment are separate.

## Accepted behavior

Anyone, signed in or not, presses **Add** on a home offer, a Category card, a search result or the Product page. The card turns into a stepper; the Product page adds its chosen quantity (1–99 Sale Units). The header **Cart** link counts lines. `/cart` lists each line by name and Sale Unit and prices it only from the anonymous `POST /api/cart/quote`: unit price, line total, items total and saving. A price that changed since the shopper saw it shows a notice with the new and old price for the rest of the visit. A Product that is no longer sold keeps its name, offers only **Remove** and is never priced. The cart lives in `sessionStorage` (`mediwish.cart`, at most 50 lines) for the tab, survives reloads, and is cleared at sign-out; it creates no account, row or reservation. `/cart` re-quotes 300 ms after an edit, when the tab becomes visible again and at the Asia/Dhaka midnight. Checkout, delivery and an account cart are later tickets ([deferred work](#remaining-obligations)).

## Coverage by acceptance and task

| Contract | Executable targets |
| --- | --- |
| AC1 one cart action on home, Category, search and Product page | E2E-23-01, 23-09; units U-F24–U-F33 |
| AC2 the cart survives a reload in the same tab | E2E-23-02, R-4; units U-F1–U-F16 |
| AC3 prices come only from the API; changes and unavailable Products are shown | E2E-23-03, 23-04, 23-05, 23-10, R-5; units U-F17–U-F23, U-F34–U-F46 |
| AC4 no account, no reservation, no state change | E2E-23-07, R-2, R-3 |
| AC5 bounded quantities and lines, Sale Unit pricing | E2E-23-08, R-1 |
| AC6 loading, failure and **Try again**; keyboard and narrow screens | E2E-23-06; `cartA11y.spec.ts`; smoke |
| Real browser client against the real API | [`tests/cartQuote.integration.test.ts`](tests/cartQuote.integration.test.ts.md) |

Files: [`cartPages.spec.ts`](tests/browser/cartPages.spec.ts.md) (E2E-23-01–04, 07–10), [`cartApi.spec.ts`](tests/browser/cartApi.spec.ts.md) (E2E-23-05), [`cartOutage.spec.ts`](tests/browser/cartOutage.spec.ts.md) (E2E-23-06), [`cartRegression.spec.ts`](tests/browser/cartRegression.spec.ts.md) (R-1–R-5), [`cartSmoke.spec.ts`](tests/browser/cartSmoke.spec.ts.md) and [`cartA11y.spec.ts`](tests/browser/cartA11y.spec.ts.md) (T7), helpers [`cartSupport.ts`](tests/browser/cartSupport.ts.md) and their units [`cartCheckoutHelpers.test.ts`](tests/cartCheckoutHelpers.test.ts.md). Tags: `@t23` plus one of `@t23-T5` … `@t23-T7` and one of `@t23-ui`, `@t23-api`, `@regression`, `@smoke`, `@a11y`. Earlier stories whose pages gained the cart action were updated in place: E2E-17-14, E2E-18-16 and E2E-19-10, and the Tab walk in `storefrontA11y.spec.ts`.

Every test has a positive control that holds only once the feature exists: an **Add** button, the header cart link, `/cart`, or a `200` quote. Before implementation `/cart` was a 404 and the quote route was refused with `403` by the CSRF filter, so a refusal alone would have passed. The red run (78 tests, 76 failed; the 2 passing tests are unchanged Ticket 19 checks) is recorded in the ticket's tracker evidence.

## Frontend implementation (T3)

[`cartStore.ts`](src/cart/cartStore.ts.md), [`AddToCartButton`](src/cart/AddToCartButton.tsx.md), [`AddToCartForm`](src/cart/AddToCartForm.tsx.md), [`CartLink`](src/cart/CartLink.tsx.md), [`CartView`](src/cart/CartView.tsx.md), [`cartQuote.ts`](src/lib/cartQuote.ts.md) and the [`/cart` route](<src/app/(store)/cart/page.tsx.md>); the card, Product page, header and session provider changes are listed in the [index](index.md#ticket-23-guest-cart-implementation).

## Development gates

From the worktree's `frontend`, with tools activated, the 55433 UTF-8 test cluster and a per-run role (implementation plan §2.2), and ports `18115`/`3115` free (check first; never stop another session's process):

```powershell
npm run verify
npm run test:browser -- --grep "@t23"
npm run test:browser -- --grep "@t23-T6"
npm run test:browser -- --grep "@smoke"
```

`npm run verify` and a browser run both build into `.next`; never run them at the same time.

## Verification

2026-12-04, `70521c5` plus the uncommitted Ticket 23 working tree:

- The 78 Ticket 23 browser cases and the three updated earlier cases passed on Chrome and Edge (15:03–15:06), after the review fixes.
- `npm run verify` passed lint, typecheck, the unit tests and the production build.

Final cumulative run on the same tree, after review rounds 1–3: `npm run verify` 63 files, 1,523 passed; `npm run test:integration` 13 files, 22 passed, and the probe reported liveness and readiness up; the full `npx playwright test` 1,506 passed, 12 skipped (the opt-in demonstration specs), 0 failed.

## Remaining obligations

Deferred by design and owned elsewhere: the account cart and guest-to-account merge (Ticket 24); Checkout, Delivery, Total and the sign-in link on `/cart`, and re-reading prices at checkout (Ticket 25); rerunning `@t23` after the catalog cache (Ticket 20). A signed-in Customer uses the same tab cart until Ticket 24; after a session expiry the cart stays with the tab.
