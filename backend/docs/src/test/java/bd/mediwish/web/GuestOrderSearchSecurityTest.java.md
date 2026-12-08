# `GuestOrderSearchSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/GuestOrderSearchSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/GuestOrderSearchSecurityTest.java)

Ticket 44 U1: the search route through the production [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md) chain with a probe controller, no PostgreSQL. It proves the matcher sits in `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES` and not in the Ticket 34 matchers; anonymous and invalid tokens `401` (`AUTHENTICATION_REQUIRED`, `WWW-Authenticate: Bearer`), Customer and DeliveryPerson `403` (`ACCESS_DENIED`), Moderator and Admin `200` without a CSRF token; the 16 KiB body limit applies only after authorization (refused actors keep `401`/`403`, a staff actor gets `400`); and `GET`, `PUT`, a trailing-slash `POST` stay denied.
