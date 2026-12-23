# `ConfigurationIT.java`

Source: [`src/test/java/bd/mediwish/health/ConfigurationIT.java`](../../../../../../../src/test/java/bd/mediwish/health/ConfigurationIT.java)

What a start refuses, over real `SpringApplication` starts and PostgreSQL. Each validator has one real start here, which shows that it is connected; the other values of its rules are in the unit tests (`AuthPropertiesTest`, `SecurityConfigurationTest`, `StorageConfigurationTest`, `NotificationConfigurationTest`, `MonitoringConfigurationTest`, `EnvironmentConfigurationTest`). The database password, the JWT secret and private setting values are never in the captured output. 6 tests.

| Test | What it proves |
| --- | --- |
| `anInvalidSettingRefusesAWebStartWithoutPrintingAValue` | Nine broken settings, one schema for all: a datasource URL the driver cannot read; with no profile (hosted rules) an insecure cookie and a short JWT secret; under `test` a blank Delivery Fee, a blank notification provider, a lease no longer than a batch of provider timeouts, a bad alert recipient, a stall time of `PT4M5S` and, as the one binder failure, a current-password attempt limit of 0. Each refuses a web start with exactly its rule. |
| `theStorageRulesFollowIdentityAndProfile` | The namespace prefix follows the identity and not the profile (testing without `test-` under `local`, production with `test-` under `test`), and local storage is refused with no local profile. Exactly the rule, no folder, no value printed. |
| `theNonWebCommandNeedsNoWebSetting` | A non-web start with a blank Delivery Fee, no notification or monitoring setting and bad values for some of them starts and closes. |
| `aMissingOrInvalidIdentityRefusesEveryStartBeforeMigration` | CT-54-01, S-54-02: identity missing, blank or `staging`, and missing on the first-Admin command: `DeploymentEnvironment.RULE`, no table, no file, no echoed value. Fails with an environment-block message if `APP_ENVIRONMENT` is set in the test process. |
| `aStartThatCouldBypassTheClaimIsRefused` | CT-54-04, R-54-05: Liquibase off, on its own URL, or with `default-schema=public`: `LIQUIBASE_RULE`, no table. The `public` row also compares the tables of `public`, and is aborted as an environment block when the role can create there. |
| `aRefusedStartEndsTheProcessWithExitCodeOne` | T70-1: a real child JVM (`MediWishApplication` with the test class path, an empty temporary folder, only the system variables it needs, no credentials) with `APP_ENVIRONMENT` absent or `staging` ends by itself within 60 seconds with exit code 1, prints the rule and not the wrong value. The child is destroyed and the folder removed also when the test fails. |
