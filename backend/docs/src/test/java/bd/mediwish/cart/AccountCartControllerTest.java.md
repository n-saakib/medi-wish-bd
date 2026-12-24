# `AccountCartControllerTest.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartControllerTest.java)

Standalone MockMvc tests of `AccountCartController` over a mocked service (Ticket 24 U-B26, U-B27). Each of the five routes writes for the principal's user id and then reads, and answers the exact cart shape: the Ticket 23 quote, explicit nulls, `seenPrices` as 2-decimal strings, `accountState` and `merge` with lower-case ids. An upper-case path id and merge id are accepted and a forged seen-prices body is ignored. Malformed path ids, one wiring set of bad bodies per route (`400`) and `text/plain` or form bodies (`415`) never reach the service; the parser tests own the body rules. `404 NOT_FOUND`, `409 CART_FULL` and `409 ACCOUNT_CLOSING` use the bounded envelope with the English root bundle text. Every answer is `no-store` without `Set-Cookie`.
