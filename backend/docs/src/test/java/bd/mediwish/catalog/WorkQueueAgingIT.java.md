# `WorkQueueAgingIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueAgingIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueAgingIT.java)

Ticket 48 work-queue boundaries, delivery load and cap (tags `integration`, `contract`).

| Method | What it proves |
| --- | --- |
| `exactBoundariesInOneTransaction` | an age of exactly a boundary is in the older bucket and one microsecond younger in the newer, for each anchor, and ties; every read is rolled back |
| `deliveryLoadOrder` | people rank by load, then by username in code-point order; the delivery-load test renames its people in SQL only after their Orders exist |
| `theLoadIsCappedAtFifty` | a read costs authentication plus two statements whatever the queues and load hold; a query, even a bare `?`, is refused; 50 of 60 people are listed (tag `performance`) |
| `aReadHeldPastTheSocketTimeoutIsABounded500AndTheRetrySucceeds` | IT-48-08b: with `orders` locked the read is a bounded `500` after the 3 s socket timeout, while the lock is still held, and the retry is `200` with the same counts; this one wait stands for every read of the one data source (tag `recovery`) |
| `reconfiguredBoundaries` | a restart with `PT12H,PT48H` keeps counts, oldest instants and load under the new buckets, 12 h falls in the second bucket and 48 h in the third, and decreasing boundaries refuse to start; runs last (tag `recovery`) |
