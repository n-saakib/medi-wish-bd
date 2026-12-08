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

Ticket 27 (CFG-27-01) adds two cases. `aBlankPaymentSettingFailsAWebStart` (parameterized): under the `test` profile, a blank `app.payments.sslcommerz.base-url`, `store-id`, `store-password`, `app.payments.callback-base-url` or `app.payments.sslcommerz.gateway-page-origins` fails a web start with root cause `IllegalStateException` whose message names the setting; the datasource password, JWT secret and store values (captured before blanking, since a blank value is contained in any output) stay out of the captured output. Until the rule constants exist the message is matched by the setting name. `theNonWebCommandNeedsNoPaymentSetting`: a `WebApplicationType.NONE` start with the five required payment settings (D16) cleared (blank, so environment values cannot fill them) succeeds; the timeouts keep their YAML defaults. The `https` rules belong to unit test U-B8; the hosted-profile cases are unchanged because `TestDatabase` now supplies the payment placeholders.
