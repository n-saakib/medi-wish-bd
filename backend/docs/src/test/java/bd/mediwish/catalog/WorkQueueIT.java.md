# `WorkQueueIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueIT.java)

Ticket 48 work queues on one running application (tags `integration`, `contract`). Every test reads a baseline first and closes the Orders it opened. Boundaries, delivery-load order and cap and configured boundaries are in [`WorkQueueAgingIT.java.md`](WorkQueueAgingIT.java.md).

| Method | What it proves |
| --- | --- |
| `anEmptyStoreHasTheExactShape` | the exact body of zeroes and nulls, boundaries `[24, 72]`, `asOf` within the database clock; runs first |
| `terminalOrdersAreInNoQueue` | finished Orders leave every queue |
| `oneAccountOrderMovesThroughEveryQueue` | one Order followed through every queue and its closing |
| `everyCountEqualsItsTabAndTheOracle` | with work in every queue: exact deltas, parity with each staff tab and the SQL oracle, work that waited long stays counted, successful reads of Order history, tracking, staff and delivery views change no table, no identifier in any body and none in the logs |
| `queuesAndLoadShareOneSnapshot` | counts and delivery load of one body belong to one moment while Orders are picked up (tag `concurrency`) |
