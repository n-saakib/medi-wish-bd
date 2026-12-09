# `ConfigurationIT.java`

Source: [`src/test/java/bd/mediwish/health/ConfigurationIT.java`](../../../../../../../src/test/java/bd/mediwish/health/ConfigurationIT.java)

## Purpose and test boundary

This integration test checks startup failure hygiene for invalid datasource and auth configuration. It supplies the same valid synthetic JWT and Argon2 dummy-verifier prerequisites used by isolated application tests, then uses a synthetic datasource password and malformed JDBC URL. This makes the assertion reach datasource URL validation instead of failing earlier on required auth configuration, while keeping all values out of captured startup output.

## Class and method

| Member | Behavior and reason |
| --- | --- |
| `ConfigurationIT` | Failsafe integration test tagged for integration and security behavior. `OutputCaptureExtension` makes the logging boundary observable. |
| `invalidDatasourceConfigurationFailsBeforeConnectingWithoutPrintingPassword(CapturedOutput output)` | Starts `MediWishApplication` with valid synthetic auth properties and an invalid datasource URL, requires an `IllegalArgumentException` mentioning JDBC URL validation, then requires a bounded failure log containing the generic failure marker but not the synthetic datasource password. |

| `anInvalidAuthSettingFailsStartupWithAValidDatasource(...)` | With no active profile, so the hosted rules apply, and with a valid test datasource and explicit CORS origin, a non-secure refresh cookie fails startup with `hosted auth cookies must be Secure` and a JWT secret under 32 bytes fails with `auth JWT secret must be Base64 of at least 32 bytes`; `app.auth.current-password.attempts-per-window=0` and `window=PT0S` each fail with their exact startup message. The output omits the secret and the datasource password. |
| `mailCaptureRefusesStartupWithoutALocalOrTestProfile(...)` | With no active profile, `app.mail.transport=memory` fails startup with the `app.mail.transport requires only local or test active profiles` rule, so capture adapters never serve hosted or unnamed profiles. The output omits the datasource password. |
| `run(properties, profiles...)` | Starts the application with the given profiles (none for the hosted rules) and the properties taking precedence. Only the `test` profile is named. |

The test deliberately asserts the root cause and privacy property rather than a vendor-specific full stack trace, keeping the contract useful across Spring Boot patch updates.

## Verification

Run as part of the default Maven `verify` lifecycle with the real PostgreSQL test environment available for the other integration tests. The auth cases create and drop one guarded test schema; no development credentials are used.

Verified 2026-09-27 on `ed1e006`: `./mvnw.cmd -o verify` passed 171 unit and 109 integration tests (1 expected compatibility skip); `./mvnw.cmd -o -Pcompatibility verify` passed 171 and 109 with no skip. `ConfigurationIT` ran 3 tests.



Ticket 15 adds serving-startup refusal for missing/unsupported provider, relative storage roots, invalid or non-test namespaces under test, and hosted use of the local adapter. Cases use guarded real PostgreSQL and verify secrets remain absent from captured output.

Storage guard cases assert the direct IllegalStateException and bounded message: SmartInitializingSingleton validation runs after singleton creation, so Spring does not wrap this refusal. The hosted guard uses no active profile, valid hosted auth and a prod-check namespace, as required by the accepted plan. Existing datasource/auth cause assertions remain intact.

Ticket 09's shared integration properties select the capture notifier for test-profile applications. The two profileless hosted fixture methods explicitly override app.notification.security.adapter=disabled so their three auth/storage cases still isolate the intended startup guard. NotificationConfigurationTest separately proves capture is refused without local/test profiles; this fixture override does not change production notification policy or weaken the asserted auth/storage rules. Test-profile storage failures keep capture enabled.

Ticket 25 adds `aBlankDeliveryFeeFailsAWebStartButNotTheNonWebCommand`: with `app.checkout.delivery-fee` blank, a web start fails with root cause `IllegalStateException` and the `DeliveryFee` rule message, while the same properties with `WebApplicationType.NONE` start; the datasource password and JWT secret never reach the captured output. The `run` helper gained an optional web application type.

Ticket 26 (CFG-26-01) adds two cases. `aBlankNotificationProviderFailsAWebStartButTheNonWebCommandNeedsNoNotificationSetting`: with `app.notifications.provider` blank, a web start fails with root cause `IllegalStateException` and message `NotificationConfiguration.PROVIDER_RULE`, while a `WebApplicationType.NONE` start with every `app.notifications.*` key removed succeeds. `aLeaseNoLongerThanABatchOfProviderTimeoutsFailsAWebStart`: `batch-size=50` (50 × `PT10S` ≥ the `PT2M` lease) fails with `NotificationConfiguration.LEASE_RULE`. Both assert the datasource password and JWT secret stay out of the captured output. The rule messages themselves are owned by `NotificationConfigurationTest` (U-N14); `localAdapterRefusesHostedProfiles` is unchanged because the notification check runs as a `SmartLifecycle` after the storage guard.

Ticket 53: R-53-05 clears `app.notifications.provider` explicitly in the CFG-26-01 non-web row, so an `APP_NOTIFICATIONS_PROVIDER` environment variable cannot supply it. CT-53-04 adds `anInvalidMonitoringSettingFailsAWebStartWithoutEchoingIt` (each invalid 3.2 value, including `worker-stall-after=PT4M5S`, fails a web start with the matching `MonitoringConfiguration` rule constant and no echoed recipient) and `theNonWebCommandNeedsNoMonitoringSetting`.

## Ticket 54 environment isolation

Expected edits: the datasource case sets `app.environment=testing` explicitly (its base is `syntheticAuthProperties()`); the `dev-images` storage row expects `StorageConfiguration.TEST_NAMESPACE_RULE`; `localAdapterRefusesHostedProfiles` runs with the production identity so it still reaches `LOCAL_PROFILE_RULE`; the `MonitoringConfiguration.ENVIRONMENT_RULE` row is removed; `anInvalidAuthSettingFailsStartupWithAValidDatasource` and `aBlankNotificationProviderFails...` are tagged `regression` (R-54-01).

New cases (refusals are read through `NestedExceptionUtils.getMostSpecificCause`, which must be an `IllegalStateException`; the database password, JWT secret and other tracked values are checked with `ApiAssertions.assertOmits`, which never prints them):

| Method | Case |
| --- | --- |
| `aMissingOrInvalidIdentityRefusesEveryStartBeforeMigration` | CT-54-01: identity missing, blank or `staging`, and missing on the first-Admin command (started with `WebApplicationType.NONE`, because the type is fixed before initializers see the property) → `DeploymentEnvironment.RULE` (pinned to `app.environment must be production or testing`); no table in the run schema, no capture file, no namespace directory, no echoed value. A missing row fails with an environment-block message if `APP_ENVIRONMENT` is set in the test process. |
| `aStartWithoutAnIdentityIsRefused` | S-54-02 (`sanity`): the missing row alone. |
| `theNamespacePrefixRuleFollowsTheIdentity` | CT-54-03: `testing` + `it-t54-<hex>` under `local` → `TEST_NAMESPACE_RULE`; `production` + `test-t54-<hex>` under `test` → `NON_TEST_NAMESPACE_RULE`; no namespace or root echoed, no directory created; a directory a broken guard created is deleted in `finally`, confined to the storage root. |
| `aStartThatCouldBypassTheClaimIsRefused` | CT-54-04 / R-54-05 (`contract`, `regression`): Liquibase disabled, its auto-configuration excluded, or any of `spring.liquibase.url/user/password` set → `EnvironmentConfiguration.LIQUIBASE_RULE`, no table, marker value not echoed. |
| `aLiquibaseDefaultSchemaOtherThanTheClaimedOneIsRefused` | CT-54-04 / R-54-05: `spring.liquibase.default-schema=public` → `LIQUIBASE_RULE`, run schema empty, `public` table count unchanged; aborted as an environment block when the role can create in `public`. |
| `aTestingStartRefusesALiveProviderOrNoCaptureDirectory` | R-54-01 (`regression`): `provider=ssl-wireless` or a blank capture directory on a testing start is refused; nothing captured. |

Written test-first on 2026-12-09; compiles against the Ticket 54 production classes. Not yet run.
