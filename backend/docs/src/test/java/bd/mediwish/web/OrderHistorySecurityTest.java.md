# `OrderHistorySecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/OrderHistorySecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/OrderHistorySecurityTest.java)

Ticket 33 U-B5 through the production `SecurityConfiguration` filter chain with a mocked `CurrentUserAuthentication` and a probe controller, without PostgreSQL. `USER_ORDER_READS` matches the list and detail `GET`s, which are protected routes but not Bearer commands, and nothing else (`POST`, trailing slash, extra segment, `HEAD`, `PUT`, `DELETE`). Anonymous and invalid Bearer reads are `401 AUTHENTICATION_REQUIRED`; Customer, Delivery Person, Moderator and Admin read `200`; every answer is `no-store` with a request id and no cookie. V3 answers recorded for a signed-in Customer: trailing slash, extra segment and `HEAD` `401`; `PUT`/`DELETE` `403` (CSRF); `..`, `%2E%2E`, `%2F` and `%00` `400` (firewall). `CheckoutSecurityTest.otherMethodsAndPathsAreDenied` stays unchanged.

Ticket 38 U-B8: the owner cancel is a protected Bearer command for every signed-in role (anonymous and invalid `401`), not a read and not the staff route, and its body is limited before authorization.
