# `CheckoutRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutRecoveryIT.java)

Ticket 25 IT-3 (tag `recovery`): a request whose answer is lost (raw socket closed unread) commits once and the retry replays `200` without a password and writes nothing; after `TestApplication.restart(Map)` with fee `20.00`, stored Orders replay with their 17.25 fee, a total reviewed at the old fee is `CHECKOUT_CHANGED`, and a new Order stores 20.00. The fee is restored in `finally`. 2 tests.
