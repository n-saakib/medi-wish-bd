# `WorkQueueSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/WorkQueueSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/WorkQueueSecurityTest.java)

Ticket 48 U-B3: the work-queue route through the production filter chain without PostgreSQL. `GET` is for Admin and Moderator, Customer and Delivery person get `403`, no token gets `401`, other methods are `403` without CSRF and `401` with it, other paths stay denied even for an Admin, and the handler is not reached before authorization.
