# `tests/browser/banglaJourney.spec.ts`

Source: [`../../../tests/browser/banglaJourney.spec.ts`](../../../tests/browser/banglaJourney.spec.ts)

Ticket 65 Bangla journeys **E2E-65-04 to E2E-65-07**, tagged `@t65 @t65-T5 @regression`, on the main site (3115) in contexts with the `NEXT_LOCALE=bn` cookie. Bangla text is read from `bn.json` through `banglaCopy`; checkout fields are found by their ids (`#checkout-recipientName`, `-mobile`, `-addressLine`, `-city`) because the ids do not depend on the language. Order states are read from the database (`storedOrders`).

| Test | What it proves |
| --- | --- |
| E2E-65-04 | Guest COD journey: home, search, Product, add two, `/cart` (Summary equals the API quote, Bengali digits), Checkout, an invalid mobile shows `addresses.fieldInvalid` and sends no placement, then the placed Order: Latin Tracking Number and password in `code`, totals equal quote + fee in Bengali digits; one `PLACED` COD Order exists; `/track` lookup shows the same total and the Bangla status; the captured SMS (and any email) has no Bengali text and the SMS equals the English `messages.properties` template. |
| E2E-65-05 | A Customer's wrong password shows `errors.authenticationFailed`; after signing in, `/account/orders` shows the Latin Tracking Number, the Bangla status, the total in Bengali digits and a Bengali date; the Order detail shows the total and Delivery Fee. |
| E2E-65-06 | A Moderator confirms (dialog), then marks ready choosing a DeliveryPerson, in Bangla; the DeliveryPerson picks up and records delivery on `/delivery` through Bangla dialogs; the database goes CONFIRMED, READY_FOR_DELIVERY, OUT_FOR_DELIVERY, DELIVERED; every captured notification stays English. |
| E2E-65-07 | The first placement answers 500 (with an English server message) and the second is aborted: the page shows its own `checkout.failed` copy and a retry button, never the server text; the stored cart is intact and no Order exists; the third attempt places exactly one Order. |

Helpers: [`banglaJourneySupport.ts`](banglaJourneySupport.ts.md), [`checkoutSupport.ts`](checkoutSupport.ts.md), [`cartSupport.ts`](cartSupport.ts.md). Written test-first: red until Ticket 65 T2 (catalogs) and the page tasks.

First focused browser run (2026-12-20): the cart Summary and `/track/order` amounts are read after the quote and the order have loaded (the Summary is `aria-busy` until then).
