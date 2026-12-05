# `AccountRecoverySecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java)

Runs the production `SecurityConfiguration` chain with a probe controller for the Ticket 07 routes. Both Admin routes answer `401` anonymously, `200` for `ADMIN` and `403 ACCESS_DENIED` for every other role; the same token loses access once its current role changes. Completion is public, needs no CSRF token and never authenticates a Bearer header. 17 KiB bodies are refused with `400` on the command (with and without a token) and on completion.
