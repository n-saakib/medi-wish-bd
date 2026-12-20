# `AccountCartControllerTest.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartControllerTest.java)

Standalone MockMvc tests of `AccountCartController` through `WebTestFixtures.catalogMvc` with a mocked service (Ticket 24 U-B26, U-B27): each of the five routes answers the section 4.2 shape (the `cart` tree equals the serialized Ticket 23 quote, explicit nulls, `seenPrices` as 2-decimal strings, `accountState` between `seenPrices` and `merge`, `merge` only on a merge with a lower-case merge id); the principal's user id is the only owner input; each command calls its write and then `read`; an upper-case path id is accepted; a forged seen-prices body is ignored; bad path ids and bodies are `400` before any service call; `text/plain` and form bodies are `415`; `404 NOT_FOUND`, `409 CART_FULL` and `409 ACCOUNT_CLOSING` use the bounded envelope with the `messages.properties` text; every answer is `no-store` without `Set-Cookie`. 3 tests.

Ticket 65: reads `ResourceBundle.getBundle("messages", Locale.ROOT)` in the cart-full check with `ResourceBundle.getBundle("messages", Locale.ROOT)`, the English root bundle, so the result does not depend on the JVM's default language (a `bn` host would otherwise read `messages_bn`). No assertion changed.
