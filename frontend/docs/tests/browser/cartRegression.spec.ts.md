# `tests/browser/cartRegression.spec.ts`

Source: [`../../../tests/browser/cartRegression.spec.ts`](../../../tests/browser/cartRegression.spec.ts)

Ticket 23 T6 browser regressions; the backend halves are in `PublicCartQuoteIT` (S-1), `AccountCartRegressionIT` (S-2, Rec-2) and `ConcurrentAccountCartIT` (C-1). A quote stores nothing, so there is no backend restart case (Rec-1).

- **R-1**: a `Box of 50 strips` at quantity 2 is priced `৳2,300.00`, shown as 2 with its Sale Unit text unchanged.
- **R-2**: adding, editing, removing and repeated API quotes change no table (session tables excluded).
- **R-3**: three identical quote replays return identical bodies and change nothing; a real double-click on **Add** leaves quantity 1; a quote failed once then retried leaves quantities unchanged (`@recovery`).
- **R-4** (`@security`, `@cross-03-23`, `@cross-23-24`; rewritten for Ticket 24 on 2026-12-05): a separately opened tab starts empty (D1) and the guest journey writes no `cart_lines` or `cart_merges` row and no cart cookie; sign-in moves the guest cart into the account (guest key removed, one merge), a separately opened tab then shows the account cart without storing it, and UI sign-out leaves an empty guest cart, clears the search and keeps the account cart; with a failed merge the guest lines stay, and a session revoked from another request context fails its restore with 401, keeping those lines and clearing the search; they merge at the next sign-in; a mid-visit expiry sends the visitor to sign in and hides the account cart without copying it into the tab; at the end the only cart rows are this Customer's one line and two merges.
- **R-5** (`@security`): tampered storage with a `price` key, quantity 500, a bad id and an unknown UUID quotes only the two valid lines without a price, shows the unknown one as unavailable by its stored name, and the next change saves a cleaned value.

Tags: `@t23`, `@t23-T6`, `@regression`. Written test-first on 2026-12-04: each test fails on the missing Add button, Product page form or quote route.

Ticket 25 (`@cross-23-25`, added 2026-12-06): R-4 also requires the guest journey to leave `orders`, `order_lines` and `outbox_events` unchanged (`orderTableCounts`). Fails until Ticket 25's changeset creates those tables.
