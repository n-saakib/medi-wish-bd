# Checkout browser-helper unit tests

Source: [`../../tests/checkoutSupport.test.ts`](../../tests/checkoutSupport.test.ts)

`tests/checkoutSupport.test.ts` checks the Ticket 25 browser helpers whose failure would let a defect or a leak pass, without a running application or PostgreSQL:

- `illustrativeDeliveryFee` is `17.25`; `trackingNumberPattern` and `guestPasswordPattern` accept only upper-case Crockford Base32 of the fixed shape.
- `secretForms` lists the displayed, canonical and lower-cased forms without duplicates; `containmentPattern` escapes `_` and `%` and refuses non-token values.
- `moneyPlus` and `checkoutTotal` add exactly in paisa and refuse non-canonical amounts.
- `expectPlacementBody` accepts a guest `201` with a password, a replay without one and an account `201`; it refuses a password on a replay or an account answer, a missing guest password, a wrong fee, a wrong Total and an extra key.
- `parseStoredPlacement` returns the stored value and never echoes a malformed one; `orderScopeSql` checks placement ids, Tracking Numbers and usernames before they reach SQL.
- The request matchers check method and exact path on the API origin; `amountAfter` reads Summary amounts after their labels; the copy templates fill as plan §7.2–7.3 states.

- Ticket 33 (2026-12-07; `node:child_process` is mocked for the file): `orderIdOf` refuses a non-Tracking Number before any SQL, refuses without the run's schema, sends the exact `SELECT` and lower-cases the id, and fails when no Order is found; `placeGuestOrderThroughApi` opens its own context on the API origin and disposes it when a step fails, posting nothing after the failed CSRF read.
- Ticket 30 (2026-12-08): `placeGuestOrderThroughApi` returns `placedAt` from the placement answer. The SQL cases need `TEST_DB_HOST=127.0.0.1` and `TEST_DB_PORT` set (as for the Ticket 33 cases).
- Ticket 27 (2026-12-08): placement checks with the method and `CONFIRMED` status; initiation request matching and body parsing; `recordCheckout` initiation counts and attempt keys; the address radios exclude the payment radios; `openGuestPlacement` disposes its context when a step fails.
- Ticket 32 (2026-12-09, in the merged "Ticket 27 and Ticket 32 checkout helpers" block): `expectPlacementBody` requires the boolean `passwordEmail` exactly beside the guest password and checks its expected value; `syntheticRecipient` has no `email` unless given; the guest fixtures send a given email as a top-level key (never inside `address`) and none otherwise, and `placeGuestOrderInContext` keeps the caller's context. The fake guest `201` carries `passwordEmail` for both methods.

23 tests; run with `npx vitest run --project unit tests/checkoutSupport.test.ts`. Written test-first on 2026-12-06.
