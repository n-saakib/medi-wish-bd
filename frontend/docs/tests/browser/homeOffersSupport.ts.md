# `tests/browser/homeOffersSupport.ts`

Source: [`../../../tests/browser/homeOffersSupport.ts`](../../../tests/browser/homeOffersSupport.ts)

Ticket 18 (homepage Offers) end-to-end helpers. Not a spec. It reuses the catalog, catalog cache, discount and storefront helpers and adds no price calculator: specs hold expected prices as literal strings.

- **Contract.** `offersPath` (`/api/discounted-products`); the body type (`{ items: PublicCard[] }`), the five-card cap (U-1) and the `Offers` heading are private.
- **Order.** `savingCompare` compares the saving share of two prices exactly, by integer cross-multiplication of paisa (D-5); `inOffersOrder` checks neighbour pairs by share, then lower-case name. Id order for equal share and name is not judged (backend `U1-06`).
- **Reads.** `offersRead` is the raw anonymous `GET`, with an optional query suffix and headers. `discountedProducts` asserts the public headers, exactly the `items` key, at most five public cards, a discount on every card, unique ids and Offers order, and returns the cards.
- **Reset.** `resetOffers` runs the Dhaka-midnight guard, ends every date-active Discount through the Admin list and "End now" routes, asserts the active count is 0, then always calls Ticket 20's `bumpCatalogVersion` (also when nothing was ended, since earlier SQL writes may have changed offers without a bump; a no-op before the `catalog_version` table exists). It never reads the offers route, so it works before the feature exists. Scheduled Discounts are untouched. `offerProduct` creates an active, priced Paracetamol strip.
- **Page.** `homeOffers(page)` locates `main section#offers`, its labelled region, its `Offers` h2, cards, a card by name, name links and image links. `cardFacts` reads name, link, generic name, Sale Unit, price, struck price (without the sr-only prefix), badge and MRP label from one card on any page; `expectOffers` asserts the exact list of card facts in order.

Unit-tested by [`tests/catalogHelpers.test.ts`](../catalogHelpers.test.ts.md).