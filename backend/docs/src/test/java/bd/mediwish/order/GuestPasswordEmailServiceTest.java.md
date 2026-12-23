# `GuestPasswordEmailServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestPasswordEmailServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestPasswordEmailServiceTest.java)

Ticket 32 U1 for [`GuestPasswordEmailService`](../../../../../main/java/bd/mediwish/order/GuestPasswordEmailService.java.md) over mocked repository, limiter, encoder, settings and transport: the send records before and after the provider call, goes to the stored email only and renders with a redacted text form; the limiter, the Order and the password are checked in that order before the lock; a recorded command replays before every other check and never sends; a replaced password, an unavailable option or a reached cap refuses without an insert; provider answers, including null and exceptions, map to outcomes; a render failure is `FAILED` without a call; a failed finish answers `UNKNOWN`.

Ticket 65 U-B5: the subject and body are the golden English under a `bn-BD` JVM default, with fallback on and off.
