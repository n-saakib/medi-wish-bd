# `WorkQueueServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/WorkQueueServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/WorkQueueServiceTest.java)

Ticket 48 U-B2 over a mocked repository: rows in any order come back in contract order; a missing, extra, repeated or renamed queue row is an `IllegalStateException`; `MESSAGES` is never aged and an empty queue has no oldest instant, even if its row carries one; `asOf` is the rows' instant; the boundaries are echoed in hours; the load limit is 50, the total is mapped and an empty load is no people; and `WorkQueueRepository.QUEUES` uses unqualified table names and embeds each `StaffOrderRepository` filter constant verbatim.
