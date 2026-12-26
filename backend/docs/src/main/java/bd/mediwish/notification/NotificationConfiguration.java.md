# `NotificationConfiguration.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationConfiguration.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationConfiguration.java)

Servlet-only wiring (`@ConditionalOnWebApplication`): binds `NotificationProperties`, enables scheduling, builds the `capture` gateway bean tolerantly (an invalid or blank directory becomes the empty path, so bean creation never throws) and registers the start check.

The start check is a `SmartLifecycle` at phase `WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE - 1`: after every `SmartInitializingSingleton` guard (so the storage guard keeps failing first), before the port opens and before scheduled tasks start. `validate(properties, identity, profiles)` (the identity is the `DeploymentEnvironment` bean) throws `IllegalStateException` with the first broken rule:

| Order | Constant | Message |
| --- | --- | --- |
| 1 | `PROVIDER_RULE` | `app.notifications.provider must be capture` |
| 2 | `CAPTURE_PROFILE_RULE` | `capture notifications require the testing environment or only local or test active profiles` |
| 3 | `CAPTURE_DIRECTORY_RULE` | `app.notifications.capture-directory must be an existing writable absolute directory` |
| 4 | `POSITIVE_RULE` | `app.notifications.batch-size, max-attempts, poll-interval, provider-timeout and retry-base must be positive` (refuses a missing, zero or negative value) |
| 5 | `LEASE_RULE` | `app.notifications.lease must be longer than batch-size x provider-timeout` |

Only `capture` exists, so rule 2 accepts it when the identity is `testing` (any profiles, or none, as on the hosted testing server), or when at least one profile is active and every active profile is `local` or `test`. A production process without only those profiles is refused; real SMS and email are Ticket 66. The other rules apply to both identities.

A non-web start creates none of these beans and needs no notification setting. Unit test: [`NotificationConfigurationTest`](../../../../../test/java/bd/mediwish/notification/NotificationConfigurationTest.java.md); web-start refusals: `ConfigurationIT` CFG-26-01.
