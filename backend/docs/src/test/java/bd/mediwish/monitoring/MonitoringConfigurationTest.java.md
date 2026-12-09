# `MonitoringConfigurationTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java)

Ticket 53 U-53-04 for `MonitoringConfiguration`: the 3.2 start rules, each refusal an `IllegalStateException` with a public constant message that echoes no configured value. `check-interval`, `worker-stall-after`, `pending-age-alert` and `exhausted-window` must be positive (`POSITIVE_RULE`); `environment` non-blank; each recipient one `@` and no whitespace; `http-server-errors-alert` at least one; `worker-stall-after` must exceed 2 × lease + poll interval (`PT4M5S` refused, `PT4M6S` accepted with the defaults); the cross rule is skipped when lease or poll interval is null or non-positive. The `StartCheck` runs one phase before the web server and refuses an invalid start. 8 tests.

## Ticket 54

The monitoring `environment` label is retired: `theEnvironmentLabelMustNotBeBlank` and the `ENVIRONMENT_RULE` import are removed, and every `MonitoringProperties` constructor call drops the environment argument.
