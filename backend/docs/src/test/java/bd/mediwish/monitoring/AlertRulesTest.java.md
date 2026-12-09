# `AlertRulesTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertRulesTest.java)

Ticket 53 U-53-01 for `AlertRules` (monitoring feature): each E10 rule at explicit instants below, at and above its threshold. Worker stall at `worker-stall-after` since the last pass (and from the signals' creation when the worker never ran); a disabled worker never stalls; `workerState` gives `RUNNING`, `STALLED`, `DISABLED`, `NOT_STARTED`. Overdue uses the oldest of the due, expired-lease and queued stages; exhausted fires on any recent count; HTTP server errors fire at the threshold increase and the first check is a baseline. A failed signal read fires only `DATABASE_UNAVAILABLE` and keeps the previous backlog alerts; a successful read clears them. Values are the 4.4 `Value` text (ISO-8601 ages, decimal counts, `n/a`). Security alert rows are deferred to Ticket 63 (OQ2). 9 tests.

## Ticket 54

`MonitoringProperties` loses its `environment` component (the label is replaced by the deployment identity), so the `"unnamed"` constructor argument is removed. No behavior change.
