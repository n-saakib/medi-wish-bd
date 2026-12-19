# `WorkQueueTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueTestApiTest.java)

Database-free unit tests of `WorkQueueTestApi`: the strict C2 body check (accepted forms and each refused deviation: keys, order, `asOf` precision, boundaries, queues, `aging`, `oldestSince`, `MESSAGES`, delivery load, forbidden keys), the body readers and deltas, the exact columns of the SQL time shift (never `outbox_events` or `notification_deliveries`), the refusal of malformed intervals and ids, and the queue anchors.
