# `WorkQueueTestReadTest.java`

Source: [`src/test/java/bd/mediwish/order/WorkQueueTestReadTest.java`](../../../../../../../src/test/java/bd/mediwish/order/WorkQueueTestReadTest.java)

Unit tests of the statement checks of `WorkQueueTestRead` (null, blank, multi-statement and more than twenty entries are refused before a transaction is opened). The transaction behaviour is proved against PostgreSQL by `WorkQueueAgingIT`.
