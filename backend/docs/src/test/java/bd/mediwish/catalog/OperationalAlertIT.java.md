# `OperationalAlertIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OperationalAlertIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OperationalAlertIT.java)

Ticket 53 alert routing, content, dedupe, retry and restart over real HTTP and PostgreSQL, one application per test. The subject label is the deployment identity (the harness runs as `testing`); the message bundle is read with `Locale.ROOT`, so the host language does not matter. Without recipients is covered by [`OperationalSignalsIT`](OperationalSignalsIT.java.md). Security alerts are deferred to Ticket 63 (OQ2). 2 tests.

| Test | What it proves |
| --- | --- |
| `eachRecipientGetsEachNoticeOnceWithOnlyTheAllowedFields` | IT-53-06, CT-53-03, IT-53-07a, IT-53-08, counted per recipient: two recipients get the exact subject (with a leftover `app.monitoring.environment=production` set) and five lines, no Order data or password, and no outbox or delivery row is written; five checks send one email; clear and reopen sends one more; a second alert fires and resolves on its own, with no reminders; after a restart a still-true condition is emailed once more (OQ6), then not again. |
| `aFailedAlertSendIsRetriedWithTheSameKey` | IT-53-07b, IT-52-04c: an alert email that is unavailable, rejected, of unknown result or throwing is logged with that result and sent again at the next check with the same dedupe key until accepted; it writes no delivery or outbox row and changes no staff view or list total. |
