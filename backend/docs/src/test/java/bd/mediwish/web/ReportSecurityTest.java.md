# `ReportSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/ReportSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/ReportSecurityTest.java)

Ticket 50 U-B3, written test-first: the report route through the production filter chain without PostgreSQL. `GET` is for Admin and Moderator, other methods are `403` without CSRF and `401` with it, other paths stay denied, and the handler is not reached before authorization.
