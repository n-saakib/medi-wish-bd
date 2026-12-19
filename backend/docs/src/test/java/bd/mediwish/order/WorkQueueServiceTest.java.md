# `WorkQueueServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/WorkQueueServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/WorkQueueServiceTest.java)

Ticket 48 U-B2 over a mocked repository: rows in any order come back in contract order; a missing or extra queue row is an `IllegalStateException`; `MESSAGES` is never aged and a zero queue has no oldest instant; the boundaries are echoed in hours; the load limit is 50 and the total is mapped; and `WorkQueueRepository.QUEUES` uses unqualified table names and embeds each `StaffOrderRepository` filter constant verbatim.
