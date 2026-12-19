# `AccountClosureSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/AccountClosureSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/AccountClosureSecurityTest.java)

Runs the production `SecurityConfiguration` filter chain over a probe controller without PostgreSQL (Ticket 46 U-B6): `USER_CLOSURE_READ` and `USER_CLOSURE_COMMAND` match only their method, both are in `PROTECTED_ROUTES`, only the command is in `BEARER_COMMAND_ROUTES`, and other methods, a trailing slash and sub-paths are not protected; anonymous and an invalid token get `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer`; every role passes the chain without CSRF or `Set-Cookie` (the exact Customer rule is the service's); a body of exactly 16 KiB passes and one byte more is `400 INVALID_REQUEST` with or without a token; `PUT`, `DELETE` and `PATCH` keep the deny-by-default `403`. 4 tests.
