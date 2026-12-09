# `ManualReviewConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewConcurrencyIT.java)

Ticket 37 IT-37-03 (C8; AC2, AC3; tags `integration`, `concurrency`; `@cross-08-37`, `@cross-34-37`). One application started with `DiscountTestApi.start(15, ControlledNotificationProviders.class)`. The 15 s JDBC read timeout is longer than the 7 s lock-observation deadline. Fixture Orders come from [`ManualReviewTestApi`](ManualReviewTestApi.java.md).

- **Barrier races (rows a, b, c, d, f).** Two commands at the same version start together behind a `CyclicBarrier`. Each race ends with exactly one `200` and one `409 STALE_UPDATE`, never a `500`. The winner is never assumed; the final state must be the winner's.
  - a. Two approves make one approval row.
  - b. Approve against reject: one review row; `ORDER_REJECTED` and `PLACED → CANCELLED` appear only if reject won.
  - c. Approve against confirm: both bump `version` (D6). The loser re-reads and succeeds once. The end state is one confirm status change, one approval row, and version v+2.
  - d. Reject against confirm: never `CONFIRMED` and `REJECTED` together; one status-change row.
  - f. Two rejects: one cancellation, one status change, one `ORDER_REJECTED` row.
- **Guessed next version (row g, D7).** A direct-connection blocker holds `SELECT … FOR UPDATE` on the Order row. A first command at v is sent and seen waiting through `ConcurrentDiscountIT.awaitBlocked(TestDatabase, pid, 1)`. A second command at v+1 is then seen waiting (`2`), and the blocker commits. The first command (approve) gets `200` and the second (reject on J, approve on L) gets `409`. Each Order has one review row; J has no `ORDER_REJECTED` row.
