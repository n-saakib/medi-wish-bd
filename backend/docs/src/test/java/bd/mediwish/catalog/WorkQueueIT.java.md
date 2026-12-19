# `WorkQueueIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueIT.java)

Ticket 48 IT-48-01, IT-48-02 and IT-48-03 (contract): the empty store (zeroes, nulls, boundaries `[24, 72]`, `asOf` within the database clock), terminal Orders in no queue, reads that write nothing, no customer data or identifier in any body, one Order followed through every queue and its closing, a guest Order, support cancellation and review rejection, and the all-queues volume of three or more Orders per queue with exact deltas, parity with each tab and the oracle. Every row reads a baseline first and closes its Orders in `finally`.
