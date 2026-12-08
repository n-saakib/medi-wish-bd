# `PaymentTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/PaymentTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PaymentTestApi.java)

Ticket 27 IT helper (E2E plan sections 4 and 5), the only way a `PaymentStart*IT` starts its application.

- **Start:** `start(stub)` and `start(stub, overrides, socketTimeoutSeconds)` start a `DiscountTestApi` whose `app.payments.*` settings point at the stub (base URL and the one allowed page origin, the stub's synthetic store values, the synthetic callback origin `http://callback.mediwish.test`, `provider-timeout` `PT2S`); `restart()` keeps them.
- **Orders:** `guestOrder(method, lines)` and `accountOrder(actor, method, lines)` place an Order with a payment method and return its Tracking Number, shown total, one-time password, body and scope; `replay(order)` resends the placement.
- **Initiation:** `attempt(order, key)` builds `{trackingNumber, attemptKey, expectedAmount}`; `initiate(order, body)` sends it on the Order's own route (also on another process); `opened` and `verifying` assert the exact `{attempt, replayed}` answers.
- **Evidence by SQL:** `attempts(tracking)` reads `payment_attempts` rows (the merchant reference never leaves the server), `gatewayUrl(reference)`, `orderRows`, `orderId`; `calls(order)` filters stub calls by the Order's references or stored recipient name.
- **Processes:** `secondProcess(overrides)` and `secondProcess(proxy, overrides)` start another process on the same schema with the stub settings; `withProxy()` gives a `DisconnectableTcpProxy` to the test database.
- **Stale-value fixtures (R1):** `reduceOrder` lowers one line of quantity 2 or more and every total in one transaction (stand-in for Ticket 39); `cancelOrder` widens `ck_orders_status` in the run schema and cancels the Order (stand-in for Ticket 38). `with(body, key, value)` edits a body (`REMOVE` drops a key).
