# `AlertMessagesTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java)

Ticket 53 U-53-03 for `AlertMessages`: the 4.4 email with subject `Medi Wish {environment}: {title} {FIRING|RESOLVED}` and exactly the body lines `Alert`, `State`, `Since`, `Value`, `Details: GET /actuator/health (Admin or Moderator).`. Titles come from `monitoring.alert.<ALERT>.title` in `messages.properties` (every alert has one; the wording is not pinned here). Resolved emails carry `Value: n/a`; a resolved `NOTIFICATIONS_EXHAUSTED` has the exact line `Value: none in the last PT1H`; the body is exactly five `Field: value` lines. 5 tests.
