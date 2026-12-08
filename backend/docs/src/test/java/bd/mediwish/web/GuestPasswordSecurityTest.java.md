# `GuestPasswordSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/GuestPasswordSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/GuestPasswordSecurityTest.java)

Ticket 45 route security through the production [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md) chain with a probe controller: `STAFF_GUEST_PASSWORD` is in `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES` and its neighbours are not in it; anonymous is `401`, Customer and Delivery Person `403`, Moderator and Admin `200` without a CSRF token; the 16 KiB body limit runs after authorization; other methods and path shapes stay denied. 4 tests.
