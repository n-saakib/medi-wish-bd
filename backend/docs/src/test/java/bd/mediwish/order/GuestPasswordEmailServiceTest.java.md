# `GuestPasswordEmailServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestPasswordEmailServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestPasswordEmailServiceTest.java)

Ticket 32 U1 for [`GuestPasswordEmailService`](../../../../../main/java/bd/mediwish/order/GuestPasswordEmailService.java.md) over mocked repository, limiter, encoder, settings and transport: the order of checks (limiter first, replay before the setting, version and cap, a replay never calls the provider), unknown Order without an Argon2 call, wrong password, moved version, option off or no email, cap reached without an insert, the outcome mapping including null and exceptions, a render failure as `FAILED` without a call, the stored email as the only recipient, and a failed finish answering `UNKNOWN`. 8 tests.
