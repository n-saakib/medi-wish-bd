# `CustomerMessageService.java`

Source: [`src/main/java/bd/mediwish/notification/CustomerMessageService.java`](../../../../../../../src/main/java/bd/mediwish/notification/CustomerMessageService.java)

Ticket 52 staff customer messages over [`NotificationRepository`](NotificationRepository.java.md) (servlet application only, like the repository).

- `messages(orderId)`: `REPEATABLE_READ`, read-only; the Order's existence then its messages in one snapshot (two statements). An unknown Order is `OrderNotFoundException`. Takes no lock and writes nothing, so the worker is never blocked or reordered.
- `followUp(orderId, messages, actorId)`: `READ_COMMITTED`, one transaction: the Order's existence, then one `UPDATE` per listed `(event, channel, occurrence)` triple (at most 200), sorted by event, channel (enum order) then occurrence regardless of request order, with one time (the injected `Clock`, truncated to microseconds) and actor, then the refreshed read, so the service costs 1 + N + 1 statements. Each `UPDATE` re-checks the state and `followed_up_at`, so a triple that is now `SENT`, pending, absent or already followed up (by anyone) is skipped and the first who/when stands; the answer is always the current body. Unlisted failures stay open (D12). Row locks serialize it with a concurrent worker `RECORD`, which writes disjoint columns; the fixed order means two concurrent follow-ups on one Order lock rows in the same order and cannot deadlock (request order could, aborting one).

Nothing is logged (D13): the follow-up columns are the audit record. No resend, retry or reschedule exists (OQ1). Unit test: [`CustomerMessageServiceTest`](../../../../../test/java/bd/mediwish/notification/CustomerMessageServiceTest.java.md).
