# `NotificationEventType.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationEventType.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationEventType.java)

The outbox event types the worker delivers: `ORDER_PLACED`; from Ticket 34, `ORDER_CONFIRMED` (written by the staff confirm only for an account Order whose customer has an email); and from Ticket 37, `ORDER_REJECTED`. Fan-out selects only these names, so an unsupported stored type stays `QUEUED` (IT-26-07). Adding a type needs a `ChannelRule` and `OrderMessages` case (both switches are exhaustive) and the message keys of its channels.

Ticket 37 adds `ORDER_REJECTED`, written by the staff reject transaction (changeset `037-manual-order-review` widens `ck_outbox_events_type`).

Ticket 40: adds `ORDER_OUT_FOR_DELIVERY`, written by every pickup.

Ticket 41 adds `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED` and `ORDER_RETURNED` (OD1, D14). A retry repeats Ticket 40's `ORDER_OUT_FOR_DELIVERY`; `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED` may occur more than once per Order (partial `uk_outbox_events_order`).

Ticket 38 adds `ORDER_CANCELLED`, written by the customer and staff cancellations (not by a Ticket 37 rejection, which keeps `ORDER_REJECTED`).

Ticket 39: adds `ORDER_REVISED`, mirroring the widened `ck_outbox_events_type`; one value is written per accepted revision, so an Order may hold up to 20. Covered by `NotificationEventTypeParityTest` and `CustomerMessageRequestsTest`.

Ticket 35: adds `REFUND_REQUESTED`, `REFUND_APPROVED` and `REFUND_REJECTED` after Ticket 38's `ORDER_CANCELLED` (eleven types before Ticket 39). The merged order is `ORDER_CANCELLED`, `ORDER_REVISED`, `REFUND_REQUESTED`, `REFUND_APPROVED`, `REFUND_REJECTED`.

Ticket 36: the thirteenth constant `REFUND_COMPLETED`, last (the enum order is the contract fixture's order, which `NotificationEventTypeParityTest` ties). The database list `ck_outbox_events_type` (rebuilt last by `036-refund-records`, after `039-order-revisions`) carries all thirteen.
