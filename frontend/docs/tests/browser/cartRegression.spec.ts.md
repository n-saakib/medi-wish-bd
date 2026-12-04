# `tests/browser/cartRegression.spec.ts`

Source: [`../../../tests/browser/cartRegression.spec.ts`](../../../tests/browser/cartRegression.spec.ts)

Ticket 23 T6 browser regressions; the backend halves, S-1, S-2, C-1, Rec-1 and Rec-2 are in `PublicCartRegressionIT`.

- **R-1**: a `Box of 50 strips` at quantity 2 is priced `৳2,300.00`, shown as 2 with its Sale Unit text unchanged.
- **R-2**: adding, editing, removing and repeated API quotes change no table (session tables excluded).
- **R-3**: three identical quote replays return identical bodies and change nothing; a real double-click on **Add** leaves quantity 1; a quote failed once then retried leaves quantities unchanged (`@recovery`).
- **R-4** (`@security`, `@cross-03-23`): a separately opened tab starts empty (D1); sign-in keeps the cart; UI sign-out clears cart and search (D4); a session revoked from another request context fails its restore with 401, keeping the cart and clearing the search; a mid-visit expiry (E2E-12-75 pattern) keeps the cart; no cart cookie and no cart table.
- **R-5** (`@security`): tampered storage with a `price` key, quantity 500, a bad id and an unknown UUID quotes only the two valid lines without a price, shows the unknown one as unavailable by its stored name, and the next change saves a cleaned value.

Tags: `@t23`, `@t23-T6`, `@regression`. Written test-first on 2026-12-04: each test fails on the missing Add button, Product page form or quote route.
