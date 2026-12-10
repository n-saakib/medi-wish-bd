# `DeliveryOutcomeNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeNotificationIT.java)

Ticket 41 IT-41-09 (tags `integration`, `contract`; OD1, D14, D15), worker off: each accepted outcome writes one outbox row at its audit instant; the worker sends `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED` (twice for two failures) and `ORDER_RETURNED` on SMS and email with the exact section 9 texts, and a retry repeats Ticket 40's pickup notice with the cash amount; never to a DeliveryPerson, never with the note or refund wording. Guests and accounts without email get SMS only, also for a staff failed attempt. Refused, replayed and rolled-back commands write no row; a rejected send keeps the outcome; a pending row counts in Ticket 53's backlog while the probes stay minimal; after a restart it is sent once. Uses `NotificationTestApi.eventDeliveries` for the repeatable types.
