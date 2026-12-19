# `application.yaml`

Source: [`src/main/resources/application.yaml`](../../../../src/main/resources/application.yaml)

## Purpose and reasoning

This file contains safe runtime defaults and environment-backed connection settings. Secrets are required from the process environment; they are not stored in source control. YAML keeps related Spring settings grouped by subsystem and makes the operational boundary visible without adding a custom configuration layer.

## Configuration map

| Section | Behavior and reason |
| --- | --- |
| `spring.application` | Names the application `medi-wish`; the startup banner is disabled for quieter logs. |
| `spring.datasource` | Builds a PostgreSQL URL from `DB_HOST`, `DB_PORT`, and required `DB_NAME`, with a two-second connect limit and a three-second `socketTimeout`. The socket timeout applies to every statement, not only health checks, so no query may run longer than three seconds; long-running work needs its own deliberate configuration. `DB_USERNAME` and `DB_PASSWORD` are required environment values. Hikari is bounded to four connections, allows zero idle connections, and fails acquisition/validation after one second. These limits keep a small launch deployment responsive when the database is unavailable. |
| `spring.jpa` | Disables open-in-view and sets Hibernate `ddl-auto` to `validate`. JPA can validate the schema, while Liquibase remains the only schema owner. |
| `spring.liquibase` | Runs `classpath:db/changelog/db.changelog-master.yaml` at startup so migrations are versioned and repeatable. |
| `management` | Exposes only the `health` and `metrics` endpoints (both read-only), disables endpoint discovery, shows root health details and components only to `ADMIN`/`MODERATOR` (Ticket 53), and defines minimal liveness/readiness groups that never show details or components. Liveness checks process state; readiness also includes the database. |
| `server.max-http-request-header-size` | Caps request headers at 16 KB to bound input handling. |
| `app.cors.allowed-origins` | Reads explicit credentialed browser origins from `APP_CORS_ALLOWED_ORIGINS`. When unset, only a process whose active profiles are all `local` or `test` may use the loopback frontend origins; a profileless process and any other profile fail startup. Wildcard origins are rejected. |
| `app.auth` | Binds `AuthProperties`: access/refresh lifetimes (`PT15M`/`P30D`, each at least one second), JWT issuer/audience, the Base64 HMAC secret from `APP_AUTH_JWT_SECRET` (validated by `JwtAccessTokenCodec`) and `cookie.secure`, which defaults to true through `APP_AUTH_COOKIE_SECURE`. Only `local`/`test` processes may set the cookie flag to false. There is no dummy-verifier setting. `app.auth.current-password` allows `attempts-per-window: 5` wrong current passwords per User per `window: PT1H` on email or mobile changes before `429 TOO_MANY_ATTEMPTS`. |
| `app.provisioning.first-admin-username` | Empty by default. Set only on the one-off first-Admin command, together with `spring.main.web-application-type=none`; `FirstAdminProvisioning` refuses to run in a serving process. |
| `logging` | Emits structured ECS console logs, suppresses noisy or potentially sensitive JDBC/connection health, pool, ORM and Liquibase messages, and keeps Hibernate errors visible at `ERROR`. The request filter logs only status and correlation ID. |
| `springdoc` | Disables API-doc generation by default. The compatibility test enables it temporarily to verify the optional dependency without publishing documentation. |
| `jobrunr` | Disables worker, dashboard and anonymous usage data by default. The compatibility test enables only the scheduler/storage boundary it is checking. |

`DB_HOST` defaults to `localhost` and `DB_PORT` to `5432`; database name and credentials have no source default. The normal local database is `medi_wish_dev`; integration tests override the datasource with an isolated schema in `medi_wish_test`. Tomcat's built-in `maxPostSize` is limited to container parameter/multipart parsing rather than JSON request deserialization, so the security chain adds a 16 KiB body ceiling to the login and registration JSON routes and the Bearer JSON commands before MVC reads them. No `server.error.include-*` settings are needed: `ApiErrorController` owns `/error` and renders only the bounded envelope, and Spring Boot's own defaults already omit messages, binding errors, stack traces and exception names.

## Use cases and limits

The file supports local startup, packaged startup and health checks with the same property names. It does not configure production secrets, external providers, business features or deployment infrastructure. Those concerns belong to later feature/configuration changes and should keep the public probes free of details and the full health and metrics readable only by Admin and Moderator, and preserve the bounded error boundary.

## Verification

`HealthIT` verifies health groups, database readiness, bounded responses, recovery and migration persistence. `ConfigurationIT` proves malformed datasource settings fail without printing a password. `DependencyCompatibilityIT` verifies the profile-specific overrides remain restricted. `AuthPropertiesTest` covers the auth settings, and `FirstAdminProvisioningIT` the provisioning property.

Ticket 15 configures servlet multipart at 3 MB file / 4 MB request and Tomcat swallow at 8 MB so oversized and unauthorized uploads yield readable bounded errors. Storage provider/root/namespace are mandatory runtime settings. The local adapter is confined to exclusively local/test serving profiles.
app.addresses.change-limits.per-week and per-month configure successful address changes (5 and 10). Both values must be present integers at least one; service construction rejects invalid limits. Limits change through configuration and restart, with no schema change.

Ticket 25 adds `app.checkout.delivery-fee: ${APP_CHECKOUT_DELIVERY_FEE:}`: the fixed Delivery Fee, with no default value. `DeliveryFee` refuses a blank or invalid value at servlet web startup; the non-web operator command does not create it. A changed fee applies to new placements after restart; stored Orders keep their own fee.

Ticket 26 adds `app.notifications`: `provider` (`${APP_NOTIFICATIONS_PROVIDER:}`, no default; only `capture` exists, local and test profiles only) and `capture-directory` (`${APP_NOTIFICATIONS_CAPTURE_DIRECTORY:}`, an existing writable absolute directory), both refused at servlet web startup when invalid; `worker-enabled` (`true`; off only stops this process from polling), `poll-interval` (`PT5S`), `lease` (`PT2M`), `provider-timeout` (`PT10S`), `max-attempts` (`5`), `retry-base` (`PT30S`) and `batch-size` (`10`). `batch-size`, `max-attempts`, `poll-interval`, `provider-timeout` and `retry-base` must be positive, and the lease must be longer than `batch-size x provider-timeout`. The non-web operator command needs none of them. Rules: [`NotificationConfiguration`](../java/bd/mediwish/notification/NotificationConfiguration.java.md).

Ticket 30 adds `app.guest-orders`: `access-lifetime` (`${APP_GUEST_ORDERS_ACCESS_LIFETIME:PT30M}`, at least 1 second) bounds a guest Order access token; `lookup-limits.window` (`PT10M`), `per-client` (`${APP_GUEST_ORDERS_LOOKUP_PER_CLIENT:100}`) and `per-tracking-number-and-client` (`5`) configure the in-memory lookup limiter (each at least 1, the window at least 1 second; invalid values stop startup). `TestDatabase` raises both limits to 1000 for ITs.

Ticket 53: the Hikari data source sets `logServerErrorDetail: false`, so PostgreSQL error details (for example the duplicated value of a unique key) never enter exception messages or logs. `spring.task.scheduling.pool.size: 2` lets the monitor run beside the notification worker. Actuator exposes only `health` and `metrics` (metrics `read-only`); health `show-details` and `show-components` are `when-authorized` with roles `ADMIN,MODERATOR`, the liveness and readiness groups never show details or components, and the `ssl` health component is off (no SSL bundle is configured). `app.monitoring`: `enabled` (`${APP_MONITORING_ENABLED:true}`), `check-interval` (`PT1M`), `alert-recipients` (`${APP_MONITORING_ALERT_RECIPIENTS:}`, a comma list; empty sends no email), `worker-stall-after` (`${APP_MONITORING_WORKER_STALL_AFTER:PT5M}`, must exceed `2 x lease + poll-interval`, so a poll interval of `PT1M` or more needs a longer value), `pending-age-alert` (`PT15M`), `exhausted-window` (`PT1H`) and `http-server-errors-alert` (`10` per check interval). Rules: [`MonitoringConfiguration`](../java/bd/mediwish/monitoring/MonitoringConfiguration.java.md).

Ticket 54: `app.environment` (`${APP_ENVIRONMENT:}`, no default) is the required deployment identity, exactly `production` or `testing`, checked by [`EnvironmentConfiguration`](../java/bd/mediwish/environment/EnvironmentConfiguration.java.md) before any bean for every application type. It claims the database schema ([`DatabaseEnvironmentClaim`](../java/bd/mediwish/environment/DatabaseEnvironmentClaim.java.md)), keys the storage namespace prefix and labels alert emails. `app.monitoring.environment` (`APP_MONITORING_ENVIRONMENT`) was removed, so a stale variable cannot relabel alerts. `spring.liquibase` must keep using the application datasource (no `url`, `user` or `password`) and stay enabled.

Ticket 48: `app.work-queues.aging-boundaries` (`PT24H,PT72H`) are the two age-bucket edges of the staff dashboard: whole positive hours, first less than second; anything else fails startup ([`WorkQueueProperties`](../java/bd/mediwish/order/WorkQueueProperties.java.md)). They are presentation, not a service level; the response echoes them in hours and the page builds its labels from them.
