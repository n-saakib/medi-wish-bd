# `NotificationEventType.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationEventType.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationEventType.java)

The outbox event types the worker delivers: `ORDER_PLACED` only. Fan-out selects only these names, so an unsupported stored type stays `QUEUED` (IT-26-07). Adding a type needs a `ChannelRule` and `OrderMessages` case (both switches are exhaustive) and three message keys.
