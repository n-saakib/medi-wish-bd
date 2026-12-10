# `NotificationFailureRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureRegressionIT.java)

Ticket 52 R-52-01 to R-52-03 (tags `integration`, `regression` only, so `-Dgroups=regression` selects exactly these; AC2, AC3; C10, C12, C13). 3 tests:

- **R-52-01.** No resend, retry, replay or send route accepts; nothing is written or sent.
- **R-52-02.** No read carries a text, subject, address, key or password.
- **R-52-03.** Twenty reads and one follow-up never reschedule a delivery; the next pass calls as expected.

R-52-04 is the unedited [`OrderNotificationSecurityIT`](OrderNotificationSecurityIT.java.md), run by name.
