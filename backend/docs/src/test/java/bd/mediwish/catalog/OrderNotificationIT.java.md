# `OrderNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationIT.java)

Ticket 26 IT-26-01 (tags `integration`, `contract`): a committed Order produces its English notifications through the controlled providers, with the exact status key set and no Guest Access Password; processing never changes `orders`, `order_lines` or `outbox_events`. 6 tests:

- **a** a guest Order reads `QUEUED`, then one English SMS without the password is `SENT` to the delivery mobile;
- **b** an account Order with an unverified email sends SMS and email with distinct dedupe keys;
- **c** an account Order without an email sends SMS only;
- **d** the email goes to the address current at send time, the SMS to the Order mobile;
- **e** an email removed after fan-out fails as `NO_RECIPIENT` without a call;
- **f** the real `capture` adapter, in a second process, writes one complete JSON file per send without the password.

One application per class; each test resets the providers and drains open work afterwards.
