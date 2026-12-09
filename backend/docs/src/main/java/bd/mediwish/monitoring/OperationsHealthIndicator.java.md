# `OperationsHealthIndicator.java`

Source: [`src/main/java/bd/mediwish/monitoring/OperationsHealthIndicator.java`](../../../../../../../src/main/java/bd/mediwish/monitoring/OperationsHealthIndicator.java)

The `operations` health component. It never queries anything itself: it reports the latest [`OperationalMonitor`](OperationalMonitor.java.md) snapshot, so `/actuator/health` stays cheap. Before the first check it is `UNKNOWN`; afterwards `DOWN` while any alert is active, else `UP`, with details `checkedAt`, `worker` (`RUNNING`, `STALLED`, `DISABLED` or `NOT_STARTED`), `lastPassAt`, `oldestOverdue` (`due`, `expiredLease`, `queued` as ISO-8601 durations or `null`), `recentlyExhausted` and sorted `activeAlerts`. Details are only shown to Admin and Moderator. Unit test: [`OperationsHealthIndicatorTest`](../../../../../test/java/bd/mediwish/monitoring/OperationsHealthIndicatorTest.java.md).
