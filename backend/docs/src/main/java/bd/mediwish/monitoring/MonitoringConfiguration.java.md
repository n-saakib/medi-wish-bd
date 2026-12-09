# `MonitoringConfiguration.java`

Source: [`src/main/java/bd/mediwish/monitoring/MonitoringConfiguration.java`](../../../../../../../src/main/java/bd/mediwish/monitoring/MonitoringConfiguration.java)

Servlet-only configuration that enables [`MonitoringProperties`](MonitoringProperties.java.md) and registers a `SmartLifecycle` start check one phase before the web server opens its port. `validate` refuses, in order: a missing or non-positive `check-interval`, `worker-stall-after`, `pending-age-alert` or `exhausted-window`; a blank `environment`; any recipient without exactly one `@` or with whitespace; `http-server-errors-alert < 1`; and `worker-stall-after <= 2 x lease + poll-interval` (from `app.notifications`, skipped when those are missing or non-positive, since the notification check reports them). Messages name the property only, never a recipient. Unit test: [`MonitoringConfigurationTest`](../../../../../test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java.md).
