# `CheckoutApi.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutApi.java)

Shared Ticket 25 IT helper over `DiscountTestApi`: an Admin and shelf category; Product fixtures (`product(price)`, `listed(kind, sellingPrice, mrp)`); a guest session (`guest()` bootstraps CSRF, then binds) and `csrfHeaders`; `placeGuest`, `placeAccount` and `fillCart`; bodies with the expected total from the public price route plus the fee (`body`, `withSavedAddress`, `address`); the strict answer check `placed(resp, status, guestPassword)` (exact keys, no cookie, format of the Tracking Number and password); and row helpers `fingerprint()`, `orderRows(tracking)` and `count(table)` used to prove refusals write nothing.
