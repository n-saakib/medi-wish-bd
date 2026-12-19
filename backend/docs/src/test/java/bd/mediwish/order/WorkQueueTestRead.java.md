# `WorkQueueTestRead.java`

Source: [`src/test/java/bd/mediwish/order/WorkQueueTestRead.java`](../../../../../../../src/test/java/bd/mediwish/order/WorkQueueTestRead.java)

Public test-tree helper in the production package, so it can reach the package-private `WorkQueueService`. `readAfter(application, statements)` opens one `REPEATABLE_READ` transaction, runs the native statements, calls `WorkQueueService.read()` in the same transaction, serializes the body with the application's mapper and always rolls back. IT-48-04 uses it to place an anchor at an exact offset from the very `now()` the read uses.
