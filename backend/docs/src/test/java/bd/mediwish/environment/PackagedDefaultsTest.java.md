# `PackagedDefaultsTest.java`

Source: [`src/test/java/bd/mediwish/environment/PackagedDefaultsTest.java`](../../../../../../../src/test/java/bd/mediwish/environment/PackagedDefaultsTest.java)

Ticket 54 R-54-01 (`regression`, surefire). Reads the packaged `application.yaml` from the classpath with `YamlPropertiesFactoryBean`, without resolving placeholders, so an inherited `APP_*` variable cannot change the result. `app.auth.jwt-secret`, `app.monitoring.alert-recipients`, `app.storage.local-root` and `app.environment` must each be exactly `${NAME:}` (empty default); `app.monitoring.environment` must be absent. Written test-first on 2026-12-09; passes with the Ticket 54 `application.yaml` (unit run, 2026-12-09).

Ticket 77: the five `app.auth.attempt-limits.*` values must be exactly their `APP_AUTH_*` placeholders with defaults `PT10M`, 5, 50, 20 and 20, because every integration run overrides them.

Ticket 78: likewise the four `app.checkout.guest-placement-limits.*` values with their `APP_CHECKOUT_GUEST_PLACEMENT_*` placeholders and defaults `PT1H`, 3, 3 and 10.

Ticket 79: `app.storage.s3.bucket` and `app.storage.s3.region` join the settings with an empty packaged default.
