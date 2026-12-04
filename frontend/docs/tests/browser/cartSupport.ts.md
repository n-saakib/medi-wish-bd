# `tests/browser/cartSupport.ts`

Source: [`../../../tests/browser/cartSupport.ts`](../../../tests/browser/cartSupport.ts)

Shared Ticket 23 guest-cart browser-test contract, built on the catalog, search, storefront and discount helpers. Not a spec. It imports no production code, so a drift from the plan fails here.

- **Constants and copy:** `cartRoute` (`/api/cart/quote`), `cartPath`, `cartStorageKey` (`mediwish.cart`), `maxQuantity` (99), `maxLines` (50), `bodyLimitBytes` (16 KiB), `reservationWords`; `cartCopy` mirrors the English `cart` messages of plan §4.7 (match `quoteFailed` with `copyText`).
- **Quote contract:** the request, quote, line, product, summary and stored-cart types and exact key sets of plan §4.2; `expectCartQuote` checks keys, request order, lower-case ids, explicit nulls, wide money and `Σ` totals with `bigint`; `expectCartRejected` checks the bounded 400/415 envelope, `no-store`, no cookie and no echo.
- **API and data:** `cartApi(http)` sends raw or validated anonymous quotes; `unknownLines`, `paddedJson` (exact UTF-8 size), `storedLine`, `requestLines`; `seedCartProduct`, `repriceProduct`, `deactivateProduct` use the staff routes.
- **Requests and storage:** `quoteBody`, `quotedLines`, `quoteResponseWhere`, `hasQuantities`, `recordQuotes`, `holdQuote` and `failQuote` (copied from `holdSearch`/`failSearch`); `storedCart`, `storedQuantities`, `writeStoredCart`; `blockSessionStorage` and `returnToTab` (hidden then visible `visibilitychange`).
- **Test fixture:** `test` extends the catalog `test` with an automatic `hydrationGuard` that runs `watchHydration` on the test's `page` and fails the test after it ends; every cart page spec imports this `test` (`cartApi.spec.ts` uses the plain catalog `test` because it opens no page).
- **Watchers:** `watchHydration` fails only on minified React errors #418/#423/#425 or "hydrat…" text (the production build prints no development warning); `watchPageErrors` keeps error names only.
- **Page helpers:** `cardCart` (its `full` locator ignores the screen-reader live region, so it proves the visible text of E9), `addFromCard`, `productCart`, `addFromProductPage` (waits for hydration before filling), `waitForHydration` (React fiber present on the element), `cartUi` (header link, `.count-dot`, `.line-item`, `.totals`, notices, states), `openCart`, `expectHeaderCount`, `stepperCount`, `summaryRow`, `expectCartShows`, `expectTargets` (44×44), `isInside`, `horizontalOverflow`.

Privacy: no Product id, name or request body is written to a title, log or URL. Written test-first on 2026-12-04; the [unit test](../cartSupport.test.ts.md) covers `paddedJson`, `storedLine`/`requestLines` and `cartCopy.headerCount`.
