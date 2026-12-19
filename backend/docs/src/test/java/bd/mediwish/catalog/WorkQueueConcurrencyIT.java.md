# `WorkQueueConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueConcurrencyIT.java)

Ticket 48 IT-48-07 (concurrency): reads while Orders move between queues never show a torn body (the two tear detectors), a read held behind a locked Order row, a confirm blocked on a lock, and the delivery load under concurrent assignment. Blockers use `awaitBlocked`.
