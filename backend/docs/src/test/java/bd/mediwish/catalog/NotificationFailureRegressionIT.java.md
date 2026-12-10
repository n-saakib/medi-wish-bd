# `NotificationFailureRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureRegressionIT.java)

Ticket 52 R-52-01 to R-52-03 and R-52-05 (tags `integration`, `regression` only, so `-Dgroups=regression` selects exactly these; AC1, AC2, AC3; C9, C10, C12, C13, C24, C25). 4 tests:

- **R-52-01.** No resend, retry, replay or send route accepts; nothing is written or sent. Since Ticket 41 `POST /api/staff/orders/{id}/retry` is the delivery retry command, so that one Order-level probe is left out.
- **R-52-02.** No read carries a text, subject, address, key or password.
- **R-52-03.** Twenty reads and one follow-up never reschedule a delivery; the next pass calls as expected.
- **R-52-05** (amended 2026-12-10 after Ticket 41). Ticket 41's failed attempt, retry, staff failed attempt (assignee demoted, restored afterwards), return and delivery run through their unedited routes beside follow-ups: each command raises the version by one, each follow-up changes no version, History, note, assignment or Order row, and no note appears in a customer-messages answer; `ORDER_DELIVERY_FAILED` #2 is a new open notice while #1's record stays; "Failed delivery" and "Failed messages" membership move independently (Delivered and Returned have no queue tab, so their status is read from the row); a Delivered Order's `EMAIL` notice is followed up and delisted. The assignee's delivery items carry no message field.

R-52-04 is the unedited [`OrderNotificationSecurityIT`](OrderNotificationSecurityIT.java.md), run by name.
