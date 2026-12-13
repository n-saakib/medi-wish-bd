# `GuestPasswordEmailRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestPasswordEmailRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestPasswordEmailRegressionIT.java)

Ticket 32 R1, tagged `integration`, `regression` and `security`, with the real worker on: with the option off an account Order still gets SMS and EMAIL `SENT` and a guest Order with a checkout email only its SMS; toggling the option writes no delivery row; a body naming an address (`email`, `to`, `recipient`, `address`) or carrying only a known placement id or command id is `400`, another browser session is `401`, and the only email call goes to the stored address. 2 tests.

Ticket 37 (V6): `settle()` counts unfanned `ORDER_REJECTED` events as open work too.

Ticket 40 (IT-40-09): `settle()` counts unfanned `ORDER_OUT_FOR_DELIVERY` events as open work too.

Ticket 41: the open-work event-type list adds the three outcome types.

Ticket 35 (W21): `settle()` waits on every event type through [`NotificationEventTypes`](../notification/NotificationEventTypes.java.md) instead of a hard-coded list.
