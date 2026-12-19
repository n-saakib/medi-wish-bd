# `WorkQueuePerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueuePerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueuePerformanceIT.java)

Ticket 48 IT-48-10 (performance): the route costs authentication plus two statements and stays under 6 KB at 0, 1, 50 and 5,000 open Orders and 60 people, for both roles; at the 100,000-Order volume the read time and the `EXPLAIN (ANALYZE, BUFFERS)` plans of the Queues and Load statements are printed, not asserted.
