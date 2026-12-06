# `tests/browser/cartPages.spec.ts`

Source: [`../../../tests/browser/cartPages.spec.ts`](../../../tests/browser/cartPages.spec.ts)

Ticket 23 T5 guest-cart pages against the real jar, PostgreSQL and the built Next server. Every test checks for production hydration errors through the `test` fixture of `cartSupport.ts`.

- **E2E-23-01** (`@cross-17-23`, `@cross-18-23`, `@cross-19-23`, `@cross-16-23`, `@cross-15-23`): Add on a home offer card, a category card, a search result and the Product page (quantity 2); header count 4; the stored cart is `v: 2` with a UUID `mergeId` (Ticket 24 E2, E3) and holds name, Sale Unit and the shown price; `/cart` lines, line image, unit prices, totals (`৳1,336.00`, saving `৳3.00`) equal the API quote for the same lines.
- **E2E-23-02**: reload keeps the lines; Increase and Remove persist across reloads; the header count follows.
- **E2E-23-03** (`@cross-14-23`, `@cross-16-23`): a staff price change shows "{name} is now ৳36.00 (was ৳27.00)."; lines and summary equal the API quote; the notice stays after editing another line (D5); after `seenPrice` is saved a reload shows none.
- **E2E-23-04** (`@cross-14-23`): a deactivated Product keeps its name and Sale Unit without a link, shows the unavailable text and only Remove; totals exclude it; no substitute; Remove lowers the header count.
- **E2E-23-07** (`@security`): the guest journey sends no register or login request, changes no table (session tables excluded), sends the quote with no `Cookie` or `Authorization`, sets no cart cookie and shows no stock or reservation wording.
- **E2E-23-08**: the Product page refuses 0 and 100, disables + at 99 and reports the cap by Sale Unit; with 50 stored lines (`seedSearchCatalog`, 51 Products) the 51st card and Product page show the `full` message, the card stays **Add** and `/cart` prices all 50 lines.
- **E2E-23-09** (`@cross-18-23`, `@cross-19-23`): a Product added on its page shows its quantity in the home, category and search card steppers, also after reload; an empty `/cart` shows the empty state, sends no quote and **Start shopping** opens `/`; the server HTML shows the loading text, `noindex` and the title; the `/cart` stepper and Remove work by keyboard.
- **E2E-23-10** (`@cross-14-23`): with `/cart` open, a price change appears after the tab becomes visible again, without a reload (D7).

Tags: `@t23`, `@t23-T5`, `@t23-ui`. Written test-first on 2026-12-04: each test fails on the missing Add button, Product page form, header cart link or `/cart` route.

Ticket 25 (`@cross-23-25`, added 2026-12-06): E2E-23-01 also checks the `/cart` Summary's Delivery (the illustrative fee 17.25) and Total (items + fee) and the **Checkout** link (`expectCartCheckout`). Fails until Ticket 25 adds them.
