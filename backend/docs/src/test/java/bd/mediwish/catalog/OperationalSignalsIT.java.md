# `OperationalSignalsIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OperationalSignalsIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OperationalSignalsIT.java)

Ticket 53 I1 signals over real HTTP and PostgreSQL, and Ticket 52 IT-52-04 (customer-message failures stay apart from service alerts). One application per test; the monitor runs only through `runOnce(now)` at explicit instants, except in R-53-06. Probe-group membership is not read directly (the minimal bodies hide it); it is implied by those bodies staying `{"status":"UP"}` and by readiness following the database. 9 tests. CI also runs this class under the `compatibility` profile and pins its path ([compatibility step](../../../../../../ci.md#compatibility-step)).

| Test | What it proves |
| --- | --- |
| `aStoppedWorkerRaisesStallAndOverdueAndResolves` | IT-53-01: after the startup pass the heartbeat-age gauge is a number; a stopped worker raises stall and overdue while probes and checkout stay up, one email each, and both resolve after a pass. |
| `aWorkerStalledInsideAProviderCallIsReportedAndRecovers` | IT-53-02: a worker held inside a provider call is `STALLED` with `expiredLease` `PT1H57M1S` and recovers after release; the Order is unchanged. |
| `exhaustedDeliveriesAlertOnceAndStayApartFromTheStaffView` | IT-53-03, IT-52-04a/b/d, with `max-attempts=2`: a refused message is listed (`REFUSED`), not counted, no alert; used-up retries count, give one email without Order data, and show as `RETRIES_USED` in staff views that name no alert; a follow-up delists and changes no count, health or alert; an unknown result counts without a second email, liveness `UP`; a `NO_RECIPIENT` row does not count; the alert resolves exactly at the end of the window. |
| `aFailingStepIsACounterAndTheQueuedWorkBecomesOverdue` | IT-53-04: a failing fan-out trigger counts `step=fan-out` three times, sends no email, and the queued event becomes overdue. |
| `aDatabaseOutageAlertsWithoutTheDatabaseAndRecovers` | IT-53-05a: outage through a proxy: readiness exactly `{"status":"DOWN"}` within 8 seconds, liveness exactly `{"status":"UP"}`, the alert is sent without the database, health `500`, recovery without restart. |
| `serverErrorsAlertPerCheckAndActuatorReadsAreNotCounted` | IT-53-05b/c: a used-up pool fails fast, shows in the Hikari timeout and server-error meters, liveness `UP`; server errors alert per check interval and actuator reads are not counted. |
| `aHeldWorkerPassDoesNotBlockTheScheduledCheck` | R-53-06: with a held worker pass the scheduled check goes on (`checkedAt` advances). |
| `theHealthBodyAndMetersKeepTheirContract` | CT-53-02, S-53-02 (`sanity`): health keys and types (`UNKNOWN` before the first check, then `UP`), no environment named, the four custom meters and their tags (`step` only), gauge values `"NaN"` before the first check, the built-in meters. Without recipients an overdue Order is logged `routed=false`, shown as `503` with the active alert and not emailed (R-54-01). |
| `theCheckAndReadsCostTheSameForOneAndTenThousandRows` | IT-53-12 (`performance`, record only; Ticket 59 owns acceptance): with one queued Order and with 10,000 seeded `SENT` deliveries, one `runOnce` runs one backlog statement and health and metric reads run the same statements; timings are printed. |
