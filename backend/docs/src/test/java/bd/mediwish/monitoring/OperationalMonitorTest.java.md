# `OperationalMonitorTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/OperationalMonitorTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/OperationalMonitorTest.java)

Ticket 53 U-53-05 to U-53-07 for `OperationalMonitor` with mocked `NotificationSignals`, a real `SimpleMeterRegistry` and a scripted per-recipient email transport. U-53-05: a pass publishes a snapshot at the microsecond-truncated instant and reads the backlog with `now - exhausted-window`; one FIRING and one RESOLVED email per recipient; no recipients logs `routed=false`; the server-error delta counts only non-`/actuator` `SERVER_ERROR` timers after a baseline; any signal-read failure fires only `DATABASE_UNAVAILABLE` and keeps backlog alerts; a throwing or unavailable send does not stop the pass and is retried next check; log lines are the three fixed forms with no recipient; `poll()` checks only when enabled; the two snapshot gauges, registered on the registry the monitor is built with (no `MeterBinder`), are untagged. U-53-06: a snapshot read during a pass returns the previous complete snapshot without blocking. U-53-07: a retried notice keeps its dedupe key and a new episode gets new keys. 11 tests.

## Ticket 54

`MonitoringProperties` calls drop the environment argument; `messages()` builds `AlertMessages` with `DeploymentEnvironment.TESTING`.
