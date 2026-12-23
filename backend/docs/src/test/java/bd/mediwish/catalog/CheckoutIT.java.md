# `CheckoutIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutIT.java)

Account and guest checkout (Ticket 25) over real HTTP and PostgreSQL through [`CheckoutApi`](CheckoutApi.java.md) and `AccountCartApi`, one application for the class. Guest command refusals, malformed bodies and logs are in [`CheckoutSecurityIT`](CheckoutSecurityIT.java.md); the frozen Order snapshot is in [`OrderHistoryIT`](OrderHistoryIT.java.md). 11 tests.

| Test | What it proves |
| --- | --- |
| `anAccountOrderStoresItsSnapshotEmptiesTheCartAndWritesOneOutboxRow` | A discounted Medicine twice plus Equipment (232.75) stores exactly the expected `orders`, `order_lines` and `outbox_events` rows and empties only the cart: applied merges, saved addresses, the `users` row and another User's cart with the same Product are equal. |
| `aGuestOrderStoresOnlyTheBindingHashAndAnArgon2VerifierOfTheShownPassword` | No owner; the binding hash and an `$argon2id$` verifier of the canonical shown password; typed NULLs. |
| `anotherUsersOrAnUnknownAddressIdIsNotFoundAndWritesNothing` | A foreign or unknown `savedAddressId` is `404` with the id not echoed; a guest naming one is `400`; no row and no cart change. |
| `aClosingAccountIsRefusedANewOrderButReplaysAnEarlierOne` | `409 ACCOUNT_CLOSING` with nothing written and the cart kept; the earlier id replays `200`; history list and detail are byte-identical during closure. |
| `aReviewedTotalThatNoLongerHoldsIsRefusedAndTheSameIdThenSucceeds` | Price change, Discount start and end, a total 0.01 lower or higher or 0.00, a deactivated, unpriced or unknown Product: `409 CHECKOUT_CHANGED`, no cookie, nothing written. After the price change and the Discount end the same placement id succeeds at the new total. |
| `anAccountCartChangedInAnotherTabIsRefusedAndKept` | Quantity changed, line added, cart emptied: each refused and the cart left as it was; the reviewed cart then places. |
| `aGuestPlacementReusedWithOtherDetailsConflictsAndAnotherBindingIsItsOwnScope` | `409 PLACEMENT_CONFLICT` with the first Tracking Number; another binding gets its own Order. |
| `anAccountPlacementReusedWithOtherDetailsConflictsAndAnotherUserIsItsOwnScope` | The same for an account, with the cart kept; a Moderator and a guest reusing the id get their own Orders. |
| `aResponseLostAfterCommitReplaysWithoutAPasswordAndWritesNothing` | Guest and account requests whose connection is closed unread commit once and replay `200` without a password, also 400 days later (pricing calendar); a new id with the same cart is a second Order. |
| `aRestartWithAnotherFeeKeepsStoredOrdersAndPricesNewOnesWithTheNewFee` | The slice's one restart: stored Orders replay with fee 17.25, the old total is refused, a new Order stores fee 20.00 (group `fee`); another account's cart with seen prices is equal and its merge replays with one merge row (group `cart and merge`). The fee is restored and checked. |
| `aFailureAtCommitWritesNothingKeepsTheCartAndTheSameIdThenPlacesOnce` | A deferred trigger on `orders`, then on `outbox_events`, fails the commit: `500 INTERNAL_ERROR`, no row and the cart kept; without it the same id places once. |
