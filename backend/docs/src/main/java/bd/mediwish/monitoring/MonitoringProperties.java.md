# `MonitoringProperties.java`

Source: [`src/main/java/bd/mediwish/monitoring/MonitoringProperties.java`](../../../../../../../src/main/java/bd/mediwish/monitoring/MonitoringProperties.java)

Record bound to `app.monitoring`: `enabled`, `check-interval`, `environment` (alert email label), `alert-recipients` (null becomes an empty, immutable list), `worker-stall-after`, `pending-age-alert`, `exhausted-window` and `http-server-errors-alert`. Values and rules: [`application.yaml`](../../../../resources/application.yaml.md), [`MonitoringConfiguration`](MonitoringConfiguration.java.md).
