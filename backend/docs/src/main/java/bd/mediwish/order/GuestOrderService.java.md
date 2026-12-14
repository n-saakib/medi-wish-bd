# `GuestOrderService.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderService.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderService.java)

Ticket 30 guest Order lookup and read.

- `lookup(lookup, client)`: asks `GuestLookupLimiter` first (`TooManyAttemptsException`, `429`); reads the guest credential (`id`, verifier, version) by Tracking Number in a read-only transaction; verifies the password with the Argon2 `PasswordEncoder` outside the transaction, against a dummy verifier built at startup when no guest Order matched, so unknown and wrong answers cost the same; any failure is `AuthenticationFailedException` (`401 AUTHENTICATION_FAILED`). Success issues an access token for the Order id and version.
- `current(token)`: an invalid token is `AuthenticationRequiredException` (`401 AUTHENTICATION_REQUIRED`) without a read; otherwise one read-only `REPEATABLE_READ` transaction reads the guest Order at the token's exact version and its lines; no row (version changed, an account Order) is also `AuthenticationRequiredException`. The answer is `TrackedOrder` (the Order detail without its id).

Nothing is logged. Covered by `GuestOrderServiceTest` (U-B4) and the ITs.

Ticket 38: `current` fills `cancellation` from the current cutoff. `cancel(token)` verifies the grant (else `401`), then in one `READ_COMMITTED` write transaction locks the Order with `lockGuest` at the grant's credential version (else `401`), runs [`CustomerCancellation`](CustomerCancellation.java.md) (refusal `409`, nothing written) and answers the `TrackedOrder`. The limiter, the grant cookie and the password are untouched.

Ticket 35: the constructor takes `CustomerPayments`; `current` attaches the customer `payment` (the active collection and the latest visible refund request: two statements, read only for a granted Order).

Merge with Ticket 38 (2026-12-13): the constructor takes both `CustomerPayments` and Ticket 38's settings and cancellation; `complete` adds the lines, the `cancellation` option and then the `payment`, for `current` and `cancel` alike.

Ticket 43 (D9): `complete` takes the repository's `Found` and calls `CancellationRules.option(status, cutoff, found.requested())`, so an Out or Failed Order with an open request shows `cancellation = "REQUESTED"` instead of `SUPPORT`; every other status ignores the flag. The request reason, note and actor are never part of the customer or guest view.
