# `AccountClosureConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureConcurrencyIT.java)

Ticket 46 IT-46-03 (tags `integration`, `concurrency`, `recovery`; 15 connections; cross tags 25, 11, 12, 24, 35, 38, 07 as in the plan). "Closure first" is forced by a gate holding the users row `FOR UPDATE` while the command waits in authentication; "command first" is sequential; genuine races use a `CyclicBarrier` and assert allowed outcome sets only.

- a to c: closure with checkout, profile save, address create, cart line, cart merge, cancel and refund request. Each gated HTTP command is one request (the profile is read before the gate is taken, so only the PUT waits); a race asserts the allowed outcome set and that a `200`/`201` left its write (fingerprint changed) and a `409` left nothing (fingerprint unchanged). Row b is also driven at service level (`ProfileService.update`, `AddressBookService.create`, public services called through the application context) with the gate writing the closure: each fails with `AccountClosingException` and writes nothing. Checkout, cart, cancel and refund services are package-private, so their rows use HTTP.
- d1, d2: recovery first revokes S1 (`401`, state ACTIVE, no time); closure first then recovery keeps the state, revokes sessions and a new sign-in stays restricted.
- e: two requests released together give one `200` and one `409`; the stored time is the winner's.
- f: a lost database connection during the lock wait (`DisconnectableTcpProxy`) is a bounded `500 INTERNAL_ERROR` with no secret in it, nothing stored, and the retry succeeds once.
- g: a failing update trigger on `users` gives `500`, state ACTIVE and no time; the retry succeeds.
- h: an application restart keeps state and time; the S2 refresh token still works and stays restricted.

Ticket 47 change: IT-46-03 d1, d2 and f seed one Placed Order for the Customer before the closure request and expect `CLOSING, 1` instead of `CLOSING, 0` (a zero-count request now completes immediately); the races, gates and outcome sets are unchanged.
