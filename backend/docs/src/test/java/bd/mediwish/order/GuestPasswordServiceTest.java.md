# `GuestPasswordServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestPasswordServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestPasswordServiceTest.java)

Ticket 45 unit test for [`GuestPasswordService`](../../../../../main/java/bd/mediwish/order/GuestPasswordService.java.md) over a mocked repository, a fixed `Clock` and a controlled encoder. A verified command writes the verifier, one audit row (actor, methods, versions, microsecond time, MDC request id) and returns the password once; a not-verified command only audits and runs no Argon2; a replay is secret-free even with a stale version and other fields; a not-verified replay answers the recorded version; a command id reused for another Order, actor or outcome is a conflict; a moved version is stale for both outcomes with no write; an unknown or account Order is `404` before the command is read. 7 tests.
