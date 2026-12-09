# `ManualReviewRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewRecoveryIT.java)

Ticket 37 IT-37-06 (C9, C10; AC2, AC3; tags `integration`, `recovery`; `@cross-26-37`). The application is started with `DiscountTestApi.start(15, ControlledNotificationProviders.class)` and the worker is off.

- **a. Lost connection.** A second application is started directly with `TestApplication.start`; it reaches the database through `health.DisconnectableTcpProxy` with `socketTimeout=15`, as `AccountCartRegressionIT` Rec-3 does.
  - A direct-connection blocker locks the Order row, and an approve is sent to the proxied application. After `awaitBlocked(…, 1)` the proxy disconnects and the blocker rolls back.
  - Expected: a bounded `500 INTERNAL_ERROR` that echoes neither the id, the Tracking Number nor the reason. Nothing is written: the Order row, review rows, status changes and outbox are unchanged.
  - After reconnecting, the retry is polled until `200` and succeeds once. The same check is repeated for reject.
- **b. Rollback (C9).** Commit-time failing triggers come from `NotificationTestApi.withFailingTrigger`: approve with the trigger on `order_reviews`, reject with it on `order_status_changes`, and reject with it on `outbox_events`. Each command fails with a `500` that echoes nothing, leaves the Order `PENDING`/`PLACED` at its old version with no rows written, and succeeds exactly once after the trigger is removed.
- **c. Restart.** A is approved. G's placement notice is drained, then guest G is rejected, and the application restarts with `api.restart(TODAY)`. Afterwards:
  - The staff details are unchanged.
  - The gate reads true for A and false for G.
  - A's `contents_revision` is still 1.
  - G's guest `current` view reads `CANCELLED`.
  - G's rejection notice has not been fanned out before the first post-restart pass. One `runOnce` then sends one SMS to G's delivery mobile and no email, and the provider call's dedupe key matches the delivery.
- **d. Notice failure.** The SMS provider is scripted to `REJECT` after the placement notices are drained. After the reject and one `runOnce`, the delivery is `FAILED` while the Order stays `CANCELLED`/`REJECTED`, and the staff notification status read shows the `ORDER_REJECTED` SMS as `FAILED`.
