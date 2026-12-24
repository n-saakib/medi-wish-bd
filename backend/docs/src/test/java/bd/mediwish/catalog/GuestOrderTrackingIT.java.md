# `GuestOrderTrackingIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderTrackingIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderTrackingIT.java)

Guest Order tracking over real HTTP and PostgreSQL (Ticket 30 IT-1, IT-2 and P-1), on one application with `TestDatabase`'s high lookup limits; `GuestOrderLookupLimitIT` owns the limits and `RouteAccessIT` the methods, paths, body type and size and CSRF of the routes. Tags `integration`, `contract`, with `regression` and `performance` on the methods that came from those files. 7 tests. Failure messages never contain a Tracking Number, password, cookie or Order id.

- **Pairs.** Each Tracking Number and password opens only its own Order, with every stored line and total, also in lower case and without hyphens, and a Tracking Number in the query of the current-Order read changes nothing. The access token lives the configured 30 minutes. Crossed, unknown, account-Order and wrong-password lookups give one `401` whose body and headers (request id and date apart) are identical and set no cookie, and no user or session row is written. A bad-shape lookup is `400` without a cookie, and a `DELETE` with a wrong CSRF token is `403` with the cookie still opening.
- **Revocation and refused credentials.** A raised `guest_credential_version`, alone or with a new verifier, ends earlier access at once. A token forged with the test secret is accepted while live (the positive control for key, issuer and `ver`). An expired, altered or missing cookie, a staff or customer access token, two guest cookies, and the guest cookie's value as a Bearer on `/api/user/me` and `/api/user/me/orders` get the same `401`.
- **Restart and end.** The view is unchanged by catalog edits and a restart; ending access clears the cookie with its exact attributes.
- **No account.** Tracking creates and changes no account or session, a signed-in browser may track, a later registration with the same mobile sees no history, and a closure request does not stop tracking.
- **Replay and placement key (Ticket 30 R1, E2E-30-10).** Neither the 201 nor the 200 replay sets an access cookie; a lookup with a `placementId` key, or with the placement id or the binding value as the password, is `400 INVALID_REQUEST` without a cookie; the binding cookie alone reads nothing.
- **Log.** Captured output holds no Tracking Number, password form, token, verifier, Order id or address value.
- **Statements (Ticket 30 P-1).** A tracked read costs 5 statements for 1 and 50 lines, a lookup 1.

Also provides the static helpers (`placeGuest`, `open`, `tracked`, `mobile`, `unknownTrackingNumber`, `wrongPassword`, record `Placed`) that other guest, delivery and cancellation tests use. A rejected guest Order tracking as `CANCELLED` without review data is `ManualReviewIT#customersSeeOnlyTheCancellation`.
