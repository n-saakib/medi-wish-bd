# `NotificationEventTypes.java`

Source: [`src/test/java/bd/mediwish/notification/NotificationEventTypes.java`](../../../../../../../src/test/java/bd/mediwish/notification/NotificationEventTypes.java)

Ticket 35 (W21): a public test helper over the package-private [`NotificationEventType`](../../../../../main/java/bd/mediwish/notification/NotificationEventType.java.md). `sqlList()` returns every type, quoted and comma-separated in declaration order, so the open-work waits in [`NotificationTestApi`](../catalog/NotificationTestApi.java.md) and [`GuestPasswordEmailRegressionIT`](../catalog/GuestPasswordEmailRegressionIT.java.md) and the restored type constraint in [`NotificationFailureViewIT`](../catalog/NotificationFailureViewIT.java.md) need no edit when a type is added.
