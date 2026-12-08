# `NotificationStatusSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/NotificationStatusSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/NotificationStatusSecurityTest.java)

Ticket 26 U-N21: `POST /api/staff/orders/notification-status` through the production [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md) chain with a probe controller, as `CheckoutSecurityTest`. The route is in its matcher, `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES`; anonymous is `401`, Customer and Delivery Person `403`, Moderator and Admin `200` without CSRF; a body over 16 KiB is `400` before authentication, exactly 16 KiB passes; `GET` is `401` and `PUT`/`DELETE`/`PATCH` `403`; `text/plain` is `415`. 5 tests.
