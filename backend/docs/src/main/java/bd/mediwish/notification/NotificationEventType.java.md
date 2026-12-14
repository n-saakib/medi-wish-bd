# `NotificationEventType.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationEventType.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationEventType.java)

The outbox event types the worker delivers: `ORDER_PLACED`; from Ticket 34, `ORDER_CONFIRMED` (written by the staff confirm only for an account Order whose customer has an email); and from Ticket 37, `ORDER_REJECTED`. Fan-out selects only these names, so an unsupported stored type stays `QUEUED` (IT-26-07). Adding a type needs a `ChannelRule` and `OrderMessages` case (both switches are exhaustive) and the message keys of its channels.

Ticket 37 adds `ORDER_REJECTED`, written by the staff reject transaction (changeset `037-manual-order-review` widens `ck_outbox_events_type`).

Ticket 40: adds `ORDER_OUT_FOR_DELIVERY`, written by every pickup.

Ticket 41 adds `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED` and `ORDER_RETURNED` (OD1, D14). A retry repeats Ticket 40's `ORDER_OUT_FOR_DELIVERY`; `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED` may occur more than once per Order (partial `uk_outbox_events_order`).

Ticket 38 adds `ORDER_CANCELLED`, written by the customer and staff cancellations (not by a Ticket 37 rejection, which keeps `ORDER_REJECTED`).

Ticket 35: adds `REFUND_REQUESTED`, `REFUND_APPROVED` and `REFUND_REJECTED` after Ticket 38's `ORDER_CANCELLED` (eleven types). The database check `ck_outbox_events_type` (changeset `035-refund-requests`) and the frontend contract fixture list the same eleven; `NotificationEventTypeParityTest` ties them.

Ticket 36: the twelfth constant `REFUND_COMPLETED`, last (the enum order is the contract fixture's order). The database list `ck_outbox_events_type` carries it too.
