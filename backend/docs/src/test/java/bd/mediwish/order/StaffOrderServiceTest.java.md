# `StaffOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderServiceTest.java)

Ticket 34 U-B2, 35 U-B3, 36 U-B3, 37 U-B3, 38 U-B5, 39 U-B5, 40, 41 U-B4, 42 U-B3, 43 U-B4 and 52 for [`StaffOrderService`](../../../../../main/java/bd/mediwish/order/StaffOrderService.java.md) over mocked repositories and a fixed `Clock` at a nanosecond instant. A written command is checked as the exact ordered list of calls other than reads, so an extra or missing write fails.

- Reads: the queue reads the count then the page for every filter, skips the page past the end and does not overflow; the detail is shaped for the viewer (`ownOrder`), reads the cancellation notes only with a request, and is `404` for an absent Order; the delivery people read is limited to 200.
- Refusals, one row per command: absent Order (`404`), stale version and wrong state each write nothing; the state table also covers the review decision, assignee eligibility, a second or capped request or note, a bad revision and the refund amount, floor, date, note and own-Order rules.
- Writes: confirm, approve, reject, support cancel, ready, reassign, retry, returned, staff failed, revision, request, note, collection record and void, refund review and refund record each write their rows in statement order, at one microsecond-truncated instant, with the actor, request id, next version and the outbox row only for a customer with an email.
- Money: a record above the total opens one excess request; a void refuses an approved obligation and withdraws only a pending excess request; a full approval completes the refund; the recorded total never exceeds the collected amount.
- The lock and request text forms hold no amount or customer.
