# `tests/browser/homeOffersSupport.ts`

Source: [`../../../tests/browser/homeOffersSupport.ts`](../../../tests/browser/homeOffersSupport.ts)

Ticket 18 (homepage Offers) end-to-end helpers. Not a spec. It reuses the catalog, discount, storefront and test API helpers and adds no price calculator: specs hold expected prices as literal strings.

- **Contract.** `offersPath` (`/api/discounted-products`) and the `DiscountedProducts` body type (`{ items: PublicCard[] }`); the five-card cap (U-1) and the `Offers` heading are private constants.
- **Order.** `savingCompare` compares the saving share of two prices exactly, by integer cross-multiplication of paisa (D-5); `inOffersOrder` checks neighbour pairs by share, then lower-case name. Id order for equal share and name is not judged (backend `U1-06`/`R1-05`).
- **Reads.** `offersRead` is the raw anonymous `GET`, with an optional query suffix and headers. `discountedProducts` asserts the public headers, exactly the `items` key, at most five public cards, a discount on every card, unique ids and Offers order, and returns the cards.
- **Reset.** `resetOffers` runs the Dhaka-midnight guard, ends every date-active Discount through the Admin list and "End now" routes, and asserts the active count is 0. It never reads the offers route, so it works before the feature exists. Scheduled Discounts are untouched. `backdateDiscount` moves one Discount to yesterday with checked SQL, the one change the API refuses. `offerProduct` creates an active, priced Paracetamol strip.
- **Page.** `homeOffers(page)` locates `main section#offers`, its labelled region, its `Offers` h2, cards, a card by name, name links and image links. `cardFacts` reads name, link, generic name, Sale Unit, price, struck price (without the sr-only prefix), badge and MRP label from one card on any page; `expectOffers` asserts the exact list of card facts in order.
- **Failure harness.** `startOffersAdapter` is a loopback stand-in for the API that forwards every request to the run's API, except that its mode can fail only the offers read (`500`, correlated `404`, malformed JSON, wrong shape) or drop every connection (`down`); it counts offers reads. `startStorefront(port, apiOrigin)` starts a second `next start` from the main run's build, refuses a busy port, and its `stop` ends the process tree and waits until the port is free. If the server never answers, it ends the tree before rethrowing, so no `next start` is left on the port.

Unit-tested by [`tests/homeOffersSupport.test.ts`](../homeOffersSupport.test.ts.md).