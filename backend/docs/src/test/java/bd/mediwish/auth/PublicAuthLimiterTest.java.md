# `PublicAuthLimiterTest.java`

Source: [`src/test/java/bd/mediwish/auth/PublicAuthLimiterTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/PublicAuthLimiterTest.java)

Ticket 77 unit test of [`PublicAuthLimiter`](../../../../../main/java/bd/mediwish/auth/PublicAuthLimiter.java.md) with a mocked `Clock`: each of the four limits refuses per address, sign-in, registration and recovery count separately, and a new window allows attempts again; a released sign-in slot is free; addresses of one IPv6 `/64` share every count; a limit below 1 is refused.
