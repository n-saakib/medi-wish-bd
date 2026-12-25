# `CheckoutService.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutService.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutService.java)

Places one COD Order per placement identity `(scope, placementId)`; the scope is the User id or the binding cookie hash (Ticket 25). The steps:

1. The controller parses (`CheckoutRequests`).
2. A read-only lookup answers a known placement first: the same fingerprint replays `200`, another is `PLACEMENT_CONFLICT`.
3. Pricing runs in one read-only `REPEATABLE_READ` transaction (`CheckoutPricing`), so Products and Discounts come from one snapshot.
4. Guest only (Ticket 78): [`GuestPlacementLimiter`](GuestPlacementLimiter.java.md) takes a slot for the order mobile, the binding hash and the client address, outside any transaction. Replays and refused carts never reach it. When it refuses, the placement is looked up once more, because a first attempt may have taken the last slot and committed since step 2: that answers the replay or conflict, otherwise `429 TOO_MANY_ATTEMPTS` with nothing hashed or written.
5. Guest only: the password is generated and Argon2-hashed outside any transaction (the pool has four connections).
6. One `READ_COMMITTED` write. Account: User row lock, second lookup, `ACTIVE` check (`ACCOUNT_CLOSING`), stored cart equal to the requested lines as a map (`CHECKOUT_CHANGED`), saved address read by `(owner, id)` (`404`). Both modes then insert the Order with a new Tracking Number. Zero rows mean the placement's winner (answered from the second lookup) or a taken number (next number, at most five attempts, then `IllegalStateException`). Lines, the outbox row and, for an account, `CheckoutCart.empty` follow in the same transaction.

`placedAt` is the injected Clock truncated to microseconds, so the answer equals the stored value. Nothing here logs.

Ticket 32: the guest insert stores `request.email()` in `orders.guest_email`, and inside the same write the answer's `passwordEmail` is set when an email was given and [`StoreSettingsService`](../settings/StoreSettingsService.java.md) reports the option on (the settings read is skipped without an email). Account placements never read the option.

Ticket 38 (D18): a new placement builds its `OrderSummary` with `PLACED` and `COD`; a replay uses the stored values from `OrderRepository`.
