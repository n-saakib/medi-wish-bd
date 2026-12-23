# `OperationsHealthIndicatorTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/OperationsHealthIndicatorTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/OperationsHealthIndicatorTest.java)

`OperationsHealthIndicator` (Ticket 53 U-53-09): `UNKNOWN` before the first check, `UP` with no active alert, `DOWN` with any. The details are exactly `checkedAt`, `worker`, `lastPassAt`, `oldestOverdue` (`due`, `expiredLease`, `queued`), `recentlyExhausted` and `activeAlerts`, with null for what a disabled worker never measured.
