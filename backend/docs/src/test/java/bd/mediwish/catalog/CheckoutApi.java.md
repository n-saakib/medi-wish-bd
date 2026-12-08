# `CheckoutApi.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutApi.java)

Shared Ticket 25 IT helper over `DiscountTestApi`: an Admin and shelf category; Product fixtures (`product(price)`, `listed(kind, sellingPrice, mrp)`); a guest session (`guest()` bootstraps CSRF, then binds) and `csrfHeaders`; `placeGuest`, `placeAccount` and `fillCart`; bodies with the expected total from the public price route plus the fee (`body`, `withSavedAddress`, `address`); the strict answer check `placed(resp, status, guestPassword)` (exact keys, no cookie, format of the Tracking Number and password); the Ticket 33 raw reads `history(actor, query)` (`GET /api/user/me/orders` plus the query as given) and `detail(actor, id)` (the path segment as given, so malformed ids can be sent); the Ticket 34 raw staff calls `staffQueue(actor, query)`, `staffDetail(actor, id)` and `staffConfirm(actor, id, body)` (a `String` body is sent as given, so malformed JSON can be sent); and row helpers `fingerprint()`, `orderRows(tracking)` and `count(table)` used to prove refusals write nothing.

Ticket 30 adds guest tracking helpers: `lookupGuest(trackingNumber, password)` (`POST /api/guest-orders/lookup` with a fresh CSRF pair), `trackedOrder(cookie)` and `endTracking(cookie)` on `/api/guest-orders/current`, `csrf()`, and the static `trackingHeaders`, `lookupBody` and `accessCookie` (null without the cookie, empty when cleared, at most one allowed). Covered by `CheckoutApiTest`.

Ticket 44 adds `STAFF_GUEST_SEARCH` and `staffGuestSearch(actor, body)`: the raw `POST /api/staff/guest-orders/search` answer for a Map or a raw JSON string.

Ticket 45 adds `regenerateGuestPassword(actor, orderId, body)`: the raw `POST /api/staff/orders/{id}/guest-password` answer for a path segment and a body sent as given, so malformed ids and raw JSON can be sent.

Ticket 27 adds the payment method and the initiation routes: `body(placementId, lines, paymentMethod)` and the static `body(..., address, expectedTotal, paymentMethod)` put `paymentMethod` into the placement body (the older overloads send `COD`); `placed(resp, status, guestPassword, paymentMethod, orderStatus)` checks the stored method and status (the older check expects `COD` and `PLACED`); `GUEST_PAYMENT_ATTEMPTS` and `ACCOUNT_PAYMENT_ATTEMPTS`; `initiateGuest(guest, body)` (binding cookie and CSRF pair) and `initiateAccount(actor, body)` (Bearer, no CSRF); and the static `attemptBody(tracking, attemptKey, expectedAmount)` with exactly those three keys in that order.
