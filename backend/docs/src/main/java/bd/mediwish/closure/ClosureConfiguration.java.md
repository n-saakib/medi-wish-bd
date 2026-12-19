# `ClosureConfiguration.java`

Source: [`src/main/java/bd/mediwish/closure/ClosureConfiguration.java`](../../../../../../../src/main/java/bd/mediwish/closure/ClosureConfiguration.java)

Servlet-only wiring of the closure sweep (Ticket 47), in the pattern of `MonitoringConfiguration`: `@EnableConfigurationProperties(ClosureProperties.class)` and a `SmartLifecycle` start check (phase one before the web server starts, with the notification and monitoring start checks) that calls `ClosureProperties.validate()`, so a start with a non-positive `app.closure.sweep-interval` is refused before the port opens. A non-web start (the first-Admin operator command) needs no closure setting. The sweep's `@Scheduled` poll relies on the `@EnableScheduling` of `NotificationConfiguration`.
