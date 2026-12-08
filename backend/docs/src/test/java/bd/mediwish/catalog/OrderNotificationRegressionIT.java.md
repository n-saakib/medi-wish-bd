# `OrderNotificationRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationRegressionIT.java)

Ticket 26 IT-26-03 (tags `integration`, `regression`): the Order side of notification failures. 2 tests:

- **a** a checkout rolled back at commit (`withRollbackTrigger`), a refused placement and a replay add no outbox intent and cause no send;
- **b** a rejected or exhausted send keeps its Order unchanged (`assertOrderKept`), and the next Order still sends.

Delivery-side states and timing belong to [`OrderNotificationOutcomeIT`](OrderNotificationOutcomeIT.java.md).
