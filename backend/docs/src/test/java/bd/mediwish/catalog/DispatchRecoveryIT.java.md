# `DispatchRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchRecoveryIT.java)

Ticket 40 IT-40-06 h–j (tags `integration`, `recovery`; K15; AC3, AC6). 3 tests:

- **h Lost connection.** A second application runs through a `DisconnectableTcpProxy`; the proxy drops while pickup waits for the Order row lock held by a blocker. The answer is `500 INTERNAL_ERROR` without the Order id or Tracking Number, nothing is written, and a retry after reconnecting succeeds once (one status change, one outbox row).
- **i Failure at commit.** `failThenRetry` installs a failing trigger (`NotificationTestApi.withFailingTrigger`) on `order_assignments` for `ready` and `assignment` and on `order_status_changes` for pickup: each is `500` with nothing written and the version unchanged, then the retry succeeds once. The pickup outbox-insert failure is IT-40-09's.
- **j Restart.** Status, assignee, staff detail, assignment rows, dispatched revision and instant, and the DeliveryPerson's Ready and Out lists are identical after `api.restart`.

Failing triggers are installed only after the fixture Orders are built.
