# `DispatchNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchNotificationIT.java)

Ticket 40 IT-40-09 (tags `integration`, `contract`; K20, K15's outbox failure; AC3; @cross-26-40, @cross-53-40), worker off and run by hand with `ControlledNotificationProviders`; each case drains the placement notices first. 6 tests:

- **One intent, exact texts.** Neither `ready` nor reassignment writes an outbox row; pickup writes one `ORDER_OUT_FOR_DELIVERY` row at the audit instant (equal to `dispatched_at` and the status change). Ticket 26's worker sends SMS to the Order mobile and email to the Customer with the implementation plan section 9 texts (Tracking Number and cash amount only); no call goes to a DeliveryPerson's contacts or names one.
- **Channels as `ORDER_PLACED`.** A Customer without email and a guest get SMS only.
- **No intent without a pickup.** Gated, non-assignee, wrong-version and replayed pickups write no row; a second row for the Order is refused by `uk_outbox_events_order`.
- **Rollback (K15).** A failing outbox insert makes the pickup `500` with nothing written; the retry succeeds with one row.
- **Signals.** The pending row counts in Ticket 53's `NotificationSignals.backlog`; the liveness and readiness probes stay exactly `{status: UP}`; after the run the backlog is empty.
- **Failure and restart.** A rejected SMS leaves the delivery `FAILED` and the Order Out; a row pending across `api.restart` is delivered once.

Ticket 41 (OD1): a retry repeats `ORDER_OUT_FOR_DELIVERY`, so the duplicate-row probe in IT-40-09 now uses `ORDER_PLACED` to show `uk_outbox_events_order` still holds; the replayed pickup still writes no second row.
