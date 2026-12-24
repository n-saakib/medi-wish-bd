# `OrderNotificationConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationConcurrencyIT.java)

Ticket 26 IT-26-02 and IT-26-05 and Ticket 52 IT-52-05: the worker under two processes, late results, restarts and lost answers (tags `integration`, `concurrency`; the restart and failure methods also `recovery`). Latches, no sleeps in the races. 9 tests:

- Two processes work through 20 guest Orders while a Moderator reads the status, the staff messages and the failed list. First every send is refused and both fan out and claim until each delivery waits after one attempt (20 calls, 20 keys); after the backoff both claim again, with one send held until every Order has been read: all `SENT` after two attempts, two calls a key. Only valid state and attempt pairs are seen (after the first phase no read shows a delivery before its first attempt) and no Order is ever listed.
- A held claim expires, the second process resends it, and the late first result is fenced. Then an older attempt's result arrives while a newer attempt's claim is still open (the claim is counted up by SQL): the row is left alone, which only the attempt number can do.
- A held attempt recovered without a new claim: a late Accepted is recorded `SENT` with no second call and `updated_at` not moved back, both from `PENDING` and from `UNKNOWN` (one attempt allowed; before it the staff read is `UNCERTAIN` and the Order listed, after it neither); a late Rejected or Unavailable changes nothing.
- An intent committed after a later Order was processed is still delivered by the next pass.
- The worker records a result while the Order row is locked, writes no Order row, and a confirm then bumps the version once.
- Orders committed before a restart are sent once by the real scheduler (`worker-enabled=true`, own application).
- A send held across a restart stays `SENDING` while its claim holds, is recovered after the lease as `PENDING/INTERRUPTED` at one backoff and resent once with the same key; staff read `PENDING` at attempt 1 with no reason throughout, without the word "interrupt", then `SENT`.
- A result lost after provider receipt is resent with the same key.
- A fan-out that fails at commit leaves the event `QUEUED` and is redone once, without duplicate rows.

That eight identical parallel placements create one Order and one intent is in [`ConcurrentCheckoutIT`](ConcurrentCheckoutIT.java.md); that a role change takes effect on the next request is in [`ConcurrentRoleChangeIT`](../auth/ConcurrentRoleChangeIT.java.md) and [`StaffRoleIT`](../auth/StaffRoleIT.java.md). Follow-up races are in [`NotificationFailureFollowUpIT`](NotificationFailureFollowUpIT.java.md).
