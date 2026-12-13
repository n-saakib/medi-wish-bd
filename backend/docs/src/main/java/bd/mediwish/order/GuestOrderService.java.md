# `GuestOrderService.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderService.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderService.java)

Ticket 30 guest Order lookup and read.

- `lookup(lookup, client)`: asks `GuestLookupLimiter` first (`TooManyAttemptsException`, `429`); reads the guest credential (`id`, verifier, version) by Tracking Number in a read-only transaction; verifies the password with the Argon2 `PasswordEncoder` outside the transaction, against a dummy verifier built at startup when no guest Order matched, so unknown and wrong answers cost the same; any failure is `AuthenticationFailedException` (`401 AUTHENTICATION_FAILED`). Success issues an access token for the Order id and version.
- `current(token)`: an invalid token is `AuthenticationRequiredException` (`401 AUTHENTICATION_REQUIRED`) without a read; otherwise one read-only `REPEATABLE_READ` transaction reads the guest Order at the token's exact version and its lines; no row (version changed, an account Order) is also `AuthenticationRequiredException`. The answer is `TrackedOrder` (the Order detail without its id).

Nothing is logged. Covered by `GuestOrderServiceTest` (U-B4) and the ITs.

Ticket 35: the constructor takes `CustomerPayments`; `current` attaches the customer `payment` (the active collection and the latest visible refund request: two statements, read only for a granted Order).
