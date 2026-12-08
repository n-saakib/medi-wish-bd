# `NotificationProperties.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationProperties.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationProperties.java)

Public `@ConfigurationProperties("app.notifications")` record with exactly `provider`, `captureDirectory`, `workerEnabled`, `pollInterval`, `lease`, `providerTimeout`, `maxAttempts`, `retryBase` and `batchSize` (defaults in [`application.yaml`](../../../../resources/application.yaml.md)). There is no switch that disables transactional messages: `workerEnabled=false` only stops this process from polling (IT-26-06 pins the component list).
