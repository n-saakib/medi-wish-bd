# `OrderNotificationConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationConcurrencyIT.java)

Ticket 26 IT-26-05 (tags `integration`, `concurrency`). 8 tests:

- **a/e** two processes on one schema run passes together until 20 guest Orders are `SENT`; each delivery has one attempt and one call with a distinct key. Meanwhile Moderator status reads (at least 50, continuing up to 30 s until a delivery is seen) observe only `PENDING/0`, `SENDING/1` or `SENT/1`; the observed set must be non-empty, and the reader is joined in `finally`.
- **b** a held first claim expires; the second process recovers and resends it (`SENT`, attempt 2); after `release()` the late first result is fenced and changes nothing (the held pass is joined in `finally`); two calls, one key.
- **f** (two tests) the late-Accepted side of the fence: a held first claim expires and the second process only recovers it (`INTERRUPTED`, attempt 1; `PENDING` by default, `UNKNOWN` when that process runs with `max-attempts=1`) without claiming it again; after `release()` the held Accepted is recorded: `SENT`, attempt 1, no outcome, no due time or lease, one call, and `updated_at` is not earlier than the recovery's (the late result's pass time is earlier, so this proves `GREATEST`).
- **f** (two tests) the negative side of the fence: the same recovery to `PENDING/INTERRUPTED`, attempt 1, but the held send is released with `Rejected` or `Unavailable` (`holdThen`); only an Accepted may land on a recovered row, so the late result updates 0 rows: the held pass must complete normally (so the unchanged row proves the fence, not a crash), the stored row text is unchanged, one call.
- **c** an intent committed after a later Order was processed is still delivered by the next pass.
- **d** eight parallel identical placements create one Order, one outbox row, one delivery and one call.
