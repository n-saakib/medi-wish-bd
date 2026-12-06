# `CheckoutIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutIT.java)

Ticket 25 IT-1 over real HTTP and PostgreSQL: an account Order (a discounted Medicine with MRP twice, plus Equipment, total 232.75) stores exactly the expected `orders`, `order_lines` and `outbox_events` rows and empties the cart; a guest Order stores only the binding hash and an `$argon2id$` verifier matching the canonical shown password, with no owner; an account may use a saved address (copied), a guest `savedAddressId` is `400`. 3 tests.
