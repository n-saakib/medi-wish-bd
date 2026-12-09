# `OperationalAlertIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OperationalAlertIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OperationalAlertIT.java)

Ticket 53 alert routing and dedupe over real HTTP and PostgreSQL. IT-53-06 with CT-53-03: two recipients each get each notice with exactly the 4.4 subject and body, none of the Order's secrets, and no outbox or delivery rows are written; without recipients the alert is logged `routed=false` and still shown in health. IT-53-07a: five checks send one email; clear and reopen sends one more; a second alert is independent; no reminders. IT-53-07b: an `UNAVAILABLE` or throwing email send logs `monitoring.alert.email.failed` and is retried next check with the same dedupe key, once. IT-53-08: after a restart a still-true condition is emailed once more (OQ6), then not again. Security alerts are deferred to Ticket 63 (OQ2). 5 tests.
