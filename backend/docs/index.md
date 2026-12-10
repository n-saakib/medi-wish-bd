# Backend code documentation

This directory mirrors the checked-in backend build and source tree. Each page documents one source file or build file and is kept beside the same relative path under `docs`:

- `pom.xml` is documented by [`pom.xml.md`](pom.xml.md).
- `src/main` contains runtime code, configuration, migrations and messages.
- `src/test` contains unit, integration, compatibility and safety tests.

The source files remain the executable source of truth. A mirrored page records the current purpose, behavior, reasoning, use cases and test boundary for that file. When a source file changes, update its matching page in the same change. The Maven wrapper and generated `target/` output are build tooling or generated artifacts, so they are outside this source mirror.

Catalog checks cover control characters before trimming, stable persisted timestamp precision, full pre-existing user/session migration snapshots, immutable audit timestamps and deterministic category coverage in query-count comparisons.

## Architecture maps

| Map | Documentation |
| --- | --- |
| Database architecture | [`db-architecture.md`](db-architecture.md) |
| Backend code architecture | [`code-architecture.md`](code-architecture.md) |

## Runtime map

| Area | Documentation |
| --- | --- |
| Application entry point | [`src/main/java/bd/mediwish/MediWishApplication.java.md`](src/main/java/bd/mediwish/MediWishApplication.java.md) |
| Shared HTTP errors | [`src/main/java/bd/mediwish/web/ApiError.java.md`](src/main/java/bd/mediwish/web/ApiError.java.md), [`ApiErrors.java.md`](src/main/java/bd/mediwish/web/ApiErrors.java.md), [`ApiExceptionHandler.java.md`](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md), [`ApiErrorController.java.md`](src/main/java/bd/mediwish/web/ApiErrorController.java.md) |
| Request tracing | [`src/main/java/bd/mediwish/web/RequestCorrelationFilter.java.md`](src/main/java/bd/mediwish/web/RequestCorrelationFilter.java.md) |
| HTTP security adapters and complete own-profile route permissions | [`src/main/java/bd/mediwish/web/SecurityConfiguration.java.md`](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [`BearerAccessTokenFilter.java.md`](src/main/java/bd/mediwish/web/BearerAccessTokenFilter.java.md), [`BoundedCorsFilter.java.md`](src/main/java/bd/mediwish/web/BoundedCorsFilter.java.md), [`AuthRequestBodyLimitFilter.java.md`](src/main/java/bd/mediwish/web/AuthRequestBodyLimitFilter.java.md) |
| Shared User roles and profile | [`src/main/java/bd/mediwish/user/User.java.md`](src/main/java/bd/mediwish/user/User.java.md), [`UserRole.java.md`](src/main/java/bd/mediwish/user/UserRole.java.md), [`UserService.java.md`](src/main/java/bd/mediwish/user/UserService.java.md), [`UserProfile.java.md`](src/main/java/bd/mediwish/user/UserProfile.java.md), [`UserRepository.java.md`](src/main/java/bd/mediwish/user/UserRepository.java.md), [`UserIdentifierNormalizer.java.md`](src/main/java/bd/mediwish/user/UserIdentifierNormalizer.java.md), [`UserController.java.md`](src/main/java/bd/mediwish/user/UserController.java.md) |
| Ticket 03 auth core and HTTP contract | [`src/main/java/bd/mediwish/auth/AuthController.java.md`](src/main/java/bd/mediwish/auth/AuthController.java.md), [`AccessTokenCodec.java.md`](src/main/java/bd/mediwish/auth/AccessTokenCodec.java.md), [`AuthCoreConfiguration.java.md`](src/main/java/bd/mediwish/auth/AuthCoreConfiguration.java.md), [`AuthProperties.java.md`](src/main/java/bd/mediwish/auth/AuthProperties.java.md), [`AuthenticationFailedException.java.md`](src/main/java/bd/mediwish/auth/AuthenticationFailedException.java.md), [`AuthenticationRequiredException.java.md`](src/main/java/bd/mediwish/auth/AuthenticationRequiredException.java.md), [`AuthenticationService.java.md`](src/main/java/bd/mediwish/auth/AuthenticationService.java.md), [`CurrentUserAuthentication.java.md`](src/main/java/bd/mediwish/auth/CurrentUserAuthentication.java.md), [`InvalidRequestException.java.md`](src/main/java/bd/mediwish/auth/InvalidRequestException.java.md), [`JwtAccessTokenCodec.java.md`](src/main/java/bd/mediwish/auth/JwtAccessTokenCodec.java.md), [`PasswordVerifierPolicy.java.md`](src/main/java/bd/mediwish/auth/PasswordVerifierPolicy.java.md), [`RefreshCookieAdapter.java.md`](src/main/java/bd/mediwish/auth/RefreshCookieAdapter.java.md), [`RefreshTokenHasher.java.md`](src/main/java/bd/mediwish/auth/RefreshTokenHasher.java.md), [`RevocationReason.java.md`](src/main/java/bd/mediwish/auth/RevocationReason.java.md), [`SessionReplayException.java.md`](src/main/java/bd/mediwish/auth/SessionReplayException.java.md), [`SessionService.java.md`](src/main/java/bd/mediwish/auth/SessionService.java.md), [`UserSession.java.md`](src/main/java/bd/mediwish/auth/UserSession.java.md), [`UserSessionRefreshToken.java.md`](src/main/java/bd/mediwish/auth/UserSessionRefreshToken.java.md), [`UserSessionRefreshTokenRepository.java.md`](src/main/java/bd/mediwish/auth/UserSessionRefreshTokenRepository.java.md), [`UserSessionRepository.java.md`](src/main/java/bd/mediwish/auth/UserSessionRepository.java.md) |
| Ticket 06 first Admin, security audit and staff route | [`src/main/java/bd/mediwish/auth/FirstAdminProvisioning.java.md`](src/main/java/bd/mediwish/auth/FirstAdminProvisioning.java.md), [`FirstAdminProvisioningService.java.md`](src/main/java/bd/mediwish/auth/FirstAdminProvisioningService.java.md), [`StaffBootstrap.java.md`](src/main/java/bd/mediwish/auth/StaffBootstrap.java.md), [`StaffBootstrapRepository.java.md`](src/main/java/bd/mediwish/auth/StaffBootstrapRepository.java.md), [`StaffAccessPolicy.java.md`](src/main/java/bd/mediwish/auth/StaffAccessPolicy.java.md), [`SecurityAuditEvent.java.md`](src/main/java/bd/mediwish/auth/SecurityAuditEvent.java.md), [`SecurityAuditEventRepository.java.md`](src/main/java/bd/mediwish/auth/SecurityAuditEventRepository.java.md), [`SecurityAuditLog.java.md`](src/main/java/bd/mediwish/auth/SecurityAuditLog.java.md), [`src/main/java/bd/mediwish/staff/StaffController.java.md`](src/main/java/bd/mediwish/staff/StaffController.java.md) |
| Password-confirmed email and mobile changes | [`CurrentPasswordConfirmation.java.md`](src/main/java/bd/mediwish/auth/CurrentPasswordConfirmation.java.md), [`CurrentPasswordAttemptLimit.java.md`](src/main/java/bd/mediwish/auth/CurrentPasswordAttemptLimit.java.md), [`CurrentPasswordAttemptLimitRepository.java.md`](src/main/java/bd/mediwish/auth/CurrentPasswordAttemptLimitRepository.java.md), [`CurrentPasswordInvalidException.java.md`](src/main/java/bd/mediwish/auth/CurrentPasswordInvalidException.java.md), [`TooManyAttemptsException.java.md`](src/main/java/bd/mediwish/auth/TooManyAttemptsException.java.md), [`ContactChangeSecurity.java.md`](src/main/java/bd/mediwish/auth/ContactChangeSecurity.java.md) |
| Runtime configuration | [`src/main/resources/application.yaml.md`](src/main/resources/application.yaml.md) |
| Local backend environment template | [`.env.example.md`](.env.example.md) |
| Database migrations: shared User, sessions, unique case-insensitive email index, first-Admin bootstrap and security audit (`010`), one role per User (`011`, search path pinned by `014`), profile (`012`), catalog (`013`) and current-password attempt limits (`019`) | [`src/main/resources/db/changelog/db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md) |
| Public error messages | [`src/main/resources/messages.properties.md`](src/main/resources/messages.properties.md) |

## Test map

| Boundary | Documentation |
| --- | --- |
| Health and restart behavior, including denied-route error bounds, HEAD checks, CSRF-before-authorization, redaction and request correlation | [`HealthIT.java.md`](src/test/java/bd/mediwish/health/HealthIT.java.md) |
| Integration harness: run-owned test schema, role safety, application launch under the `test` profile and shared response assertions | [`TestDatabase.java.md`](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md), [`TestDatabaseGuardTest.java.md`](src/test/java/bd/mediwish/testsupport/TestDatabaseGuardTest.java.md), [`TestApplication.java.md`](src/test/java/bd/mediwish/testsupport/TestApplication.java.md), [`ApiAssertions.java.md`](src/test/java/bd/mediwish/testsupport/ApiAssertions.java.md) — safe database, version, role and privilege guard failures are reported separately |
| Connection-loss simulation | [`DisconnectableTcpProxy.java.md`](src/test/java/bd/mediwish/health/DisconnectableTcpProxy.java.md), [`DisconnectableTcpProxyTest.java.md`](src/test/java/bd/mediwish/health/DisconnectableTcpProxyTest.java.md) |
| Configuration privacy and hosted auth startup rules | [`ConfigurationIT.java.md`](src/test/java/bd/mediwish/health/ConfigurationIT.java.md) |
| Optional dependency compatibility | [`DependencyCompatibilityIT.java.md`](src/test/java/bd/mediwish/compatibility/DependencyCompatibilityIT.java.md) |
| Error contract | [`ApiErrorsTest.java.md`](src/test/java/bd/mediwish/web/ApiErrorsTest.java.md) — bounded API errors, a response left open for the status log, plus simulated 404/500 `DispatcherType.ERROR` requests through standalone MockMvc; [`ApiExceptionHandlerTest.java.md`](src/test/java/bd/mediwish/web/ApiExceptionHandlerTest.java.md) — domain failures and unreadable JSON |
| Shared User registration rules | [`UserServiceTest.java.md`](src/test/java/bd/mediwish/user/UserServiceTest.java.md) — isolated username, password (including preservation of meaningful whitespace), mobile and optional-email boundaries; [`UserIdentifierNormalizerTest.java.md`](src/test/java/bd/mediwish/user/UserIdentifierNormalizerTest.java.md); [`UserProfileTest.java.md`](src/test/java/bd/mediwish/user/UserProfileTest.java.md) — the profile record's fields |
| Ticket 03 auth-core unit seams | [`AuthenticationServiceTest.java.md`](src/test/java/bd/mediwish/auth/AuthenticationServiceTest.java.md), [`CurrentUserAuthenticationTest.java.md`](src/test/java/bd/mediwish/auth/CurrentUserAuthenticationTest.java.md), [`JwtAccessTokenCodecTest.java.md`](src/test/java/bd/mediwish/auth/JwtAccessTokenCodecTest.java.md), [`PasswordVerifierPolicyTest.java.md`](src/test/java/bd/mediwish/auth/PasswordVerifierPolicyTest.java.md), [`RefreshTokenHasherTest.java.md`](src/test/java/bd/mediwish/auth/RefreshTokenHasherTest.java.md), [`SessionServiceTest.java.md`](src/test/java/bd/mediwish/auth/SessionServiceTest.java.md), [`AuthPropertiesTest.java.md`](src/test/java/bd/mediwish/auth/AuthPropertiesTest.java.md) — identifier resolution, full-length staff password sessions, current-password settings, JWT algorithm/key/claim/time rejection, coherent current-role/session status, credential-state validation and multi-family revocation |
| Auth HTTP contracts | [`AuthControllerTest.java.md`](src/test/java/bd/mediwish/auth/AuthControllerTest.java.md) — bounded invalid-registration error, login length boundaries, cookie expiry and auth/session contracts |
| Populated legacy Customer migration | [`LegacyUserMigrationIT.java.md`](src/test/java/bd/mediwish/user/LegacyUserMigrationIT.java.md) — applies the real changelog through `003`, upgrades with `004+`, preserves mixed-case email values and historical Argon2 verifiers, verifies the unique case-insensitive email index, Customer-role backfill, email login and profile access, and that duplicate legacy emails halt `009` with the rows unchanged |
| Ticket 03 auth PostgreSQL journeys on one shared context (with the Ticket 06 staff helpers) | [`AuthApi.java.md`](src/test/java/bd/mediwish/auth/AuthApi.java.md), [`RegistrationIT.java.md`](src/test/java/bd/mediwish/auth/RegistrationIT.java.md), [`SignInIT.java.md`](src/test/java/bd/mediwish/auth/SignInIT.java.md), [`SessionIT.java.md`](src/test/java/bd/mediwish/auth/SessionIT.java.md), [`ConcurrentSessionIT.java.md`](src/test/java/bd/mediwish/auth/ConcurrentSessionIT.java.md), [`ProfileIT.java.md`](src/test/java/bd/mediwish/auth/ProfileIT.java.md) — registration, sign-in and identifier collisions, refresh rotation, replay, response loss, commit-failure recovery, logout, CSRF/origin rejection, lock-ordered concurrent refresh, Bearer placement and current identity, with captured-log privacy |
| Persisted-role authorization | [`RoleAuthorizationIT.java.md`](src/test/java/bd/mediwish/auth/RoleAuthorizationIT.java.md) — current roles decide `/api/staff/me`: `ACCESS_DENIED` for a Customer, `200` once `ADMIN` is granted, on the shared context |
| Staff access and first-Admin unit seams | [`StaffAccessPolicyTest.java.md`](src/test/java/bd/mediwish/auth/StaffAccessPolicyTest.java.md), [`FirstAdminProvisioningTest.java.md`](src/test/java/bd/mediwish/auth/FirstAdminProvisioningTest.java.md), [`TestAuthSettings.java.md`](src/test/java/bd/mediwish/testsupport/TestAuthSettings.java.md) — role authorities, provisioning refusals and exit codes, synthetic auth settings |
| First-Admin PostgreSQL journeys and the 010 upgrade | [`FirstAdminProvisioningIT.java.md`](src/test/java/bd/mediwish/auth/FirstAdminProvisioningIT.java.md), [`StaffBootstrapMigrationIT.java.md`](src/test/java/bd/mediwish/auth/StaffBootstrapMigrationIT.java.md) — the operator command, one-time bootstrap and changeset `010-staff-bootstrap-and-audit` on a populated database |
| Ticket 03 session restart durability | [`SessionRestartIT.java.md`](src/test/java/bd/mediwish/auth/SessionRestartIT.java.md) |
| Secure-cookie profile rule, CSRF cookie, CORS, bearer policy and authentication request bounds | [`SecurityConfigurationTest.java.md`](src/test/java/bd/mediwish/web/SecurityConfigurationTest.java.md), [`BearerAccessTokenFilterTest.java.md`](src/test/java/bd/mediwish/web/BearerAccessTokenFilterTest.java.md), [`BoundedCorsFilterTest.java.md`](src/test/java/bd/mediwish/web/BoundedCorsFilterTest.java.md), [`AuthRequestBodyLimitFilterTest.java.md`](src/test/java/bd/mediwish/web/AuthRequestBodyLimitFilterTest.java.md), [`WebTestFixtures.java.md`](src/test/java/bd/mediwish/web/WebTestFixtures.java.md) |
| Request correlation | [`RequestCorrelationFilterTest.java.md`](src/test/java/bd/mediwish/web/RequestCorrelationFilterTest.java.md) — one server-generated UUID across normal and ERROR dispatches; one final status event, no premature 200, and no caller-supplied ID reflection |

Local commands, environment rules and dependency research are maintained in the repository's agent runbooks when those local-only files are present; the mirrored pages above document the behavior that the source tree itself guarantees.

## Catalog

Staff catalog routes use strict local request binding, typed public projections, current-role authorization and bounded errors. The controller and security pages below document adapter checks; PostgreSQL journeys document transactions and durable behavior.

| Source | Documentation |
| --- | --- |
| `src/main/java/bd/mediwish/catalog/Money.java` | [Money](src/main/java/bd/mediwish/catalog/Money.java.md) |
| `src/main/java/bd/mediwish/catalog/InvalidMoneyException.java` | [Invalid money](src/main/java/bd/mediwish/catalog/InvalidMoneyException.java.md) |
| `src/test/java/bd/mediwish/catalog/MoneyTest.java` | [Money tests](src/test/java/bd/mediwish/catalog/MoneyTest.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogArea.java` | [CatalogArea](src/main/java/bd/mediwish/catalog/CatalogArea.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductKind.java` | [ProductKind](src/main/java/bd/mediwish/catalog/ProductKind.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductStatus.java` | [ProductStatus](src/main/java/bd/mediwish/catalog/ProductStatus.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductChangeType.java` | [ProductChangeType](src/main/java/bd/mediwish/catalog/ProductChangeType.java.md) |
| `src/main/java/bd/mediwish/catalog/InvalidCatalogException.java` | [InvalidCatalogException](src/main/java/bd/mediwish/catalog/InvalidCatalogException.java.md) |
| `src/main/java/bd/mediwish/catalog/PriceRequiredException.java` | [PriceRequiredException](src/main/java/bd/mediwish/catalog/PriceRequiredException.java.md) |
| `src/main/java/bd/mediwish/catalog/IdConflictException.java` | [IdConflictException](src/main/java/bd/mediwish/catalog/IdConflictException.java.md) |
| `src/main/java/bd/mediwish/catalog/CategoryNameTakenException.java` | [CategoryNameTakenException](src/main/java/bd/mediwish/catalog/CategoryNameTakenException.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogNotFoundException.java` | [CatalogNotFoundException](src/main/java/bd/mediwish/catalog/CatalogNotFoundException.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogAccessDeniedException.java` | [CatalogAccessDeniedException](src/main/java/bd/mediwish/catalog/CatalogAccessDeniedException.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogAuthorization.java` | [CatalogAuthorization](src/main/java/bd/mediwish/catalog/CatalogAuthorization.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogViews.java` | [CatalogViews](src/main/java/bd/mediwish/catalog/CatalogViews.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductRules.java` | [ProductRules](src/main/java/bd/mediwish/catalog/ProductRules.java.md) |
| `src/main/java/bd/mediwish/catalog/Category.java` | [Category](src/main/java/bd/mediwish/catalog/Category.java.md) |
| `src/main/java/bd/mediwish/catalog/CategoryRepository.java` | [CategoryRepository](src/main/java/bd/mediwish/catalog/CategoryRepository.java.md) |
| `src/main/java/bd/mediwish/catalog/PublicCatalogService.java` | [PublicCatalogService](src/main/java/bd/mediwish/catalog/PublicCatalogService.java.md) |
| `src/main/java/bd/mediwish/catalog/PublicCatalogViews.java` | [PublicCatalogViews](src/main/java/bd/mediwish/catalog/PublicCatalogViews.java.md) |
| `src/main/java/bd/mediwish/catalog/CategoryService.java` | [CategoryService](src/main/java/bd/mediwish/catalog/CategoryService.java.md) |
| `src/main/java/bd/mediwish/catalog/Product.java` | [Product](src/main/java/bd/mediwish/catalog/Product.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductRepository.java` | [ProductRepository](src/main/java/bd/mediwish/catalog/ProductRepository.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductChange.java` | [ProductChange](src/main/java/bd/mediwish/catalog/ProductChange.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductChangeRepository.java` | [ProductChangeRepository](src/main/java/bd/mediwish/catalog/ProductChangeRepository.java.md) |
| `src/main/java/bd/mediwish/catalog/ProductService.java` | [ProductService](src/main/java/bd/mediwish/catalog/ProductService.java.md) |
| `src/test/java/bd/mediwish/catalog/ProductRulesTest.java` | [ProductRulesTest](src/test/java/bd/mediwish/catalog/ProductRulesTest.java.md) |
| `src/test/java/bd/mediwish/catalog/CategoryServiceTest.java` | [CategoryServiceTest](src/test/java/bd/mediwish/catalog/CategoryServiceTest.java.md) |
| `src/test/java/bd/mediwish/catalog/ProductServiceTest.java` | [ProductServiceTest](src/test/java/bd/mediwish/catalog/ProductServiceTest.java.md) |
| `src/test/java/bd/mediwish/catalog/CatalogTestApi.java` | [CatalogTestApi](src/test/java/bd/mediwish/catalog/CatalogTestApi.java.md) |
| `src/test/java/bd/mediwish/catalog/CatalogTestApiTest.java` | [CatalogTestApiTest](src/test/java/bd/mediwish/catalog/CatalogTestApiTest.java.md) |
| `src/test/java/bd/mediwish/catalog/StaffCatalogIT.java` | [StaffCatalogIT](src/test/java/bd/mediwish/catalog/StaffCatalogIT.java.md) |
| `src/test/java/bd/mediwish/catalog/StaffCategoryIT.java` | [StaffCategoryIT](src/test/java/bd/mediwish/catalog/StaffCategoryIT.java.md) |
| `src/test/java/bd/mediwish/catalog/CatalogRegressionIT.java` | [CatalogRegressionIT](src/test/java/bd/mediwish/catalog/CatalogRegressionIT.java.md) |
| `src/test/java/bd/mediwish/catalog/ConcurrentCatalogIT.java` | [ConcurrentCatalogIT](src/test/java/bd/mediwish/catalog/ConcurrentCatalogIT.java.md) |
| `src/test/java/bd/mediwish/catalog/CatalogMigrationIT.java` | [CatalogMigrationIT](src/test/java/bd/mediwish/catalog/CatalogMigrationIT.java.md) — preserves all legacy session fields across additive018 and separately checks the null replacement binding |
| `src/test/java/bd/mediwish/catalog/CatalogQueriesIT.java` | [CatalogQueriesIT](src/test/java/bd/mediwish/catalog/CatalogQueriesIT.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogController.java` | [CatalogController](src/main/java/bd/mediwish/catalog/CatalogController.java.md) |
| `src/main/java/bd/mediwish/catalog/CatalogRequests.java` | [CatalogRequests](src/main/java/bd/mediwish/catalog/CatalogRequests.java.md) |
| `src/test/java/bd/mediwish/web/CatalogSecurityTest.java` | [CatalogSecurityTest](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md) |
| `src/test/java/bd/mediwish/catalog/CatalogControllerTest.java` | [CatalogControllerTest](src/test/java/bd/mediwish/catalog/CatalogControllerTest.java.md) |

The 2026-10-07 guarded catalog gate passed 739 units and all 11 regression, concurrency, occupied-schema migration and query integration tests at 10:26:58 Asia/Dhaka, revision `8b6924c` plus Ticket 14 working changes. Corrected transitive lock observation, Equipment dosage refusal, exact PostgreSQL RESTRICT assertions and forward finite-money constraints are covered. Product page counts remained 6 for sizes 5/20; detail counts remained 8 for one/twenty history rows. The informational execution plan establishes no latency SLA. Final full normal verification passed 739 units and 158 integration checks (one expected compatibility-only skip) at 15:27:47; full compatibility verification passed 739 units and all 159 integration checks at 15:34:26, with zero failures/errors. Logs: `final-backend-full-20261007.log` and `final-backend-compatibility-20261007.log` in the main checkout's ignored `.scratch/ticket14-verification/`. Disposable roles/schemas were released; final browser/manual completion is recorded separately in Ticket 14 evidence.

Final cumulative verification on2026-10-07,8b6924c plus frozenWIP: normal verify passed739 units and158executed integration checks (one expected compatibility-only skip) at15:27:47; compatibility verify passed739 units and159integration checks with no skips at15:34:26. Logs: main-checkout `.scratch/ticket14-verification/final-backend-{full,compatibility}-20261007.log`. All136production class/resource payloads match the ordinary browser runtime; the compatibility profile adds optional dependency jars only.

Ticket 14 review correction (2026-10-07): shared Product/Category pagination validates the signed integer JPA offset limit, with service boundary and real HTTP regressions preserving representable past-end empty pages. CatalogRegressionIT also characterizes pinned Jackson 3.1.5 duplicate-member last-value-wins and subsequent scalar validation; duplicate rejection remains excluded by T1. Current correction gates are recorded below after completion.

Correction verification on 2026-10-07 at 22:06:45 Asia/Dhaka, revision `8b6924c` plus current WIP: guarded offline Maven `verify -Dit.test=CatalogRegressionIT` passed all 746 unit tests and all 5 catalog regression integration tests with zero failures/errors/skips. Disposable roles/schemas were released. Logs: main-checkout `.scratch/ticket14-verification/review-pagination-{red-units,green-units,focused-backend}-20261007.log`; red units had 4 expected overflow-refusal failures, green units passed 12/12. The full cumulative normal and compatibility gates are still pending for this corrected candidate.

Final review-correction cumulative verification, revision `8b6924c` plus the unchanged 251-file candidate: full guarded offline Maven `verify` passed 746 units and 161 integration entries (160 executed, one expected compatibility-only skip) on 2026-10-07 at 22:14:00 Asia/Dhaka in 6:24. Full guarded offline Maven `-Pcompatibility verify` passed 746 units and all 161 integration tests with no skips on 2026-10-08 at 04:44:41 Asia/Dhaka in 8:47. Both finished with zero failures/errors and released disposable roles/schemas. Logs: main-checkout `.scratch/ticket14-verification/review-fixes-full-backend-20261007.log` and `review-fixes-full-compatibility-20261008.log`. The normal runtime jar is preserved as `review-fixes-normal-medi-wish.jar`; root evidence records production payload parity with the full-browser runtime. These results supersede the earlier pending correction-gate note; final manual accessibility acceptance remains separately tracked.
Commit preparation normalized trailing blank lines in new catalog documentation and CatalogQueriesIT; executable test content is unchanged. The staged diff check is recorded with the authorized commit.

Ticket 14 shared-contract correction moves StaleUpdateException into bd.mediwish.web for reuse across staff features; existing service and HTTP stale/no-op behavior is preserved.

Shared-contract correction verification on 2026-10-08, revision b357d50 plus Ticket 14 completion changes: guarded offline Maven `verify` passed 746 unit tests and 160 executed integration tests (one compatibility-only skip) at 09:56:32 Asia/Dhaka in 4:31. Guarded `-Pcompatibility verify` passed 746 unit tests and all 161 integration tests at 10:03:49 in 6:22, with zero failures/errors/skips. Both runs released their owned schemas and role; the final mw_run role count was zero. Existing service and HTTP seam tests preserve the same no-op/stale behavior after moving the exception to the shared web package. Logs: main-checkout `.scratch/ticket14-verification/completion-full-backend-20261008.log` and `completion-full-compatibility-20261008.log`. These are automated backend gates; final manual browser evidence remains separately required.

## Ticket 11 profile files

| Documentation | Responsibility |
| --- | --- |
| [AccountClosingException.java.md](src/main/java/bd/mediwish/user/AccountClosingException.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [AccountState.java.md](src/main/java/bd/mediwish/user/AccountState.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [IdentifierFormats.java.md](src/main/java/bd/mediwish/user/IdentifierFormats.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [InvalidProfileException.java.md](src/main/java/bd/mediwish/user/InvalidProfileException.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileController.java.md](src/main/java/bd/mediwish/user/ProfileController.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileEdit.java.md](src/main/java/bd/mediwish/user/ProfileEdit.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileRules.java.md](src/main/java/bd/mediwish/user/ProfileRules.java.md) | Profile validation, with trimmed-name length checked before space collapse |
| [ProfileService.java.md](src/main/java/bd/mediwish/user/ProfileService.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileView.java.md](src/main/java/bd/mediwish/user/ProfileView.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileRequestAdvice.java.md](src/main/java/bd/mediwish/web/ProfileRequestAdvice.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [IdentifierFormatsTest.java.md](src/test/java/bd/mediwish/user/IdentifierFormatsTest.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileMigrationIT.java.md](src/test/java/bd/mediwish/user/ProfileMigrationIT.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileRulesTest.java.md](src/test/java/bd/mediwish/user/ProfileRulesTest.java.md) | Profile validation and space-heavy trimmed-name boundary regressions |
| [ProfileServiceTest.java.md](src/test/java/bd/mediwish/user/ProfileServiceTest.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ConcurrentProfileIT.java.md](src/test/java/bd/mediwish/auth/ConcurrentProfileIT.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [UserProfileIT.java.md](src/test/java/bd/mediwish/auth/UserProfileIT.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileBodyLimitTest.java.md](src/test/java/bd/mediwish/web/ProfileBodyLimitTest.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [ProfileControllerTest.java.md](src/test/java/bd/mediwish/web/ProfileControllerTest.java.md) | Ticket 11 owner profile contract; email and mobile changes apply immediately after current-password confirmation |
| [UserProfileRegressionIT.java.md](src/test/java/bd/mediwish/auth/UserProfileRegressionIT.java.md) | Ticket 11 all-table fingerprints and immutable username across profile save, mobile stage/cancel and activation |
| [UserProfilePermissionIT.java.md](src/test/java/bd/mediwish/auth/UserProfilePermissionIT.java.md) | Ticket 11 real HTTP permission matrix: missing/malformed/revoked tokens, all four sole roles, ownership and denial persistence |
## Ticket 08 staff roles

| Source | Documentation |
| --- | --- |
| `src/main/java/bd/mediwish/admin/AdminUserController.java` | [src/main/java/bd/mediwish/admin/AdminUserController.java](src/main/java/bd/mediwish/admin/AdminUserController.java.md) |
| `src/main/java/bd/mediwish/auth/RoleAssignmentService.java` | [src/main/java/bd/mediwish/auth/RoleAssignmentService.java](src/main/java/bd/mediwish/auth/RoleAssignmentService.java.md) |
| `src/main/java/bd/mediwish/auth/RoleChangePolicy.java` | [src/main/java/bd/mediwish/auth/RoleChangePolicy.java](src/main/java/bd/mediwish/auth/RoleChangePolicy.java.md) |
| `src/main/java/bd/mediwish/auth/RoleChangeRefusedException.java` | [src/main/java/bd/mediwish/auth/RoleChangeRefusedException.java](src/main/java/bd/mediwish/auth/RoleChangeRefusedException.java.md) |
| `src/main/java/bd/mediwish/auth/UserNotFoundException.java` | [src/main/java/bd/mediwish/auth/UserNotFoundException.java](src/main/java/bd/mediwish/auth/UserNotFoundException.java.md) |
| `src/main/java/bd/mediwish/auth/UserRoleChange.java` | [src/main/java/bd/mediwish/auth/UserRoleChange.java](src/main/java/bd/mediwish/auth/UserRoleChange.java.md) |
| `src/main/java/bd/mediwish/auth/UserRoleChangeRepository.java` | [src/main/java/bd/mediwish/auth/UserRoleChangeRepository.java](src/main/java/bd/mediwish/auth/UserRoleChangeRepository.java.md) |
| `src/main/java/bd/mediwish/web/StaleUpdateException.java` | [src/main/java/bd/mediwish/web/StaleUpdateException.java](src/main/java/bd/mediwish/web/StaleUpdateException.java.md) |
| `src/test/java/bd/mediwish/admin/AdminUserControllerTest.java` | [src/test/java/bd/mediwish/admin/AdminUserControllerTest.java](src/test/java/bd/mediwish/admin/AdminUserControllerTest.java.md) |
| `src/test/java/bd/mediwish/auth/AdminUserListIT.java` | [src/test/java/bd/mediwish/auth/AdminUserListIT.java](src/test/java/bd/mediwish/auth/AdminUserListIT.java.md) |
| `src/test/java/bd/mediwish/auth/ConcurrentRoleChangeIT.java` | [src/test/java/bd/mediwish/auth/ConcurrentRoleChangeIT.java](src/test/java/bd/mediwish/auth/ConcurrentRoleChangeIT.java.md) — forced role-command, session and bearer-authentication ordering with PostgreSQL waiting-state proof |
| `src/test/java/bd/mediwish/auth/RoleAssignmentServiceTest.java` | [src/test/java/bd/mediwish/auth/RoleAssignmentServiceTest.java](src/test/java/bd/mediwish/auth/RoleAssignmentServiceTest.java.md) |
| `src/test/java/bd/mediwish/auth/RoleChangePolicyTest.java` | [src/test/java/bd/mediwish/auth/RoleChangePolicyTest.java](src/test/java/bd/mediwish/auth/RoleChangePolicyTest.java.md) |
| `src/test/java/bd/mediwish/auth/RoleChangeRecoveryIT.java` | [src/test/java/bd/mediwish/auth/RoleChangeRecoveryIT.java](src/test/java/bd/mediwish/auth/RoleChangeRecoveryIT.java.md) |
| `src/test/java/bd/mediwish/auth/StaffRoleIT.java` | [src/test/java/bd/mediwish/auth/StaffRoleIT.java](src/test/java/bd/mediwish/auth/StaffRoleIT.java.md) |
| `src/test/java/bd/mediwish/auth/StaffRoleMappingIT.java` | [src/test/java/bd/mediwish/auth/StaffRoleMappingIT.java](src/test/java/bd/mediwish/auth/StaffRoleMappingIT.java.md) |
| `src/test/java/bd/mediwish/auth/StaffRoleMigrationIT.java` | [src/test/java/bd/mediwish/auth/StaffRoleMigrationIT.java](src/test/java/bd/mediwish/auth/StaffRoleMigrationIT.java.md) |
| `src/test/java/bd/mediwish/auth/StaffRoleRegressionIT.java` | [src/test/java/bd/mediwish/auth/StaffRoleRegressionIT.java](src/test/java/bd/mediwish/auth/StaffRoleRegressionIT.java.md) |
| `src/test/java/bd/mediwish/user/UserRoleTest.java` | [src/test/java/bd/mediwish/user/UserRoleTest.java](src/test/java/bd/mediwish/user/UserRoleTest.java.md) |
| `src/test/java/bd/mediwish/user/UserTest.java` | [src/test/java/bd/mediwish/user/UserTest.java](src/test/java/bd/mediwish/user/UserTest.java.md) |

Refresh revocation freshness: [`UserSessionRefreshToken`](src/main/java/bd/mediwish/auth/UserSessionRefreshToken.java.md) exposes its foreign-key ID without loading the family before [`SessionService`](src/main/java/bd/mediwish/auth/SessionService.java.md) locks and checks current state.

Authentication and role boundaries: [UserRepository](src/main/java/bd/mediwish/user/UserRepository.java.md), [SessionService](src/main/java/bd/mediwish/auth/SessionService.java.md) and [database locking](db-architecture.md) explain coherent bearer reads under User FOR SHARE. [AuthenticationService](src/main/java/bd/mediwish/auth/AuthenticationService.java.md), [BearerAccessTokenFilter](src/main/java/bd/mediwish/web/BearerAccessTokenFilter.java.md) and [RoleAuthorizationIT](src/test/java/bd/mediwish/auth/RoleAuthorizationIT.java.md) distinguish the single role, production revocation and direct policy fixtures.

## Ticket 15 source mirrors

| Project file | Documentation |
| --- | --- |
| [`src/main/java/bd/mediwish/catalog/ImageLimitReachedException.java`](../src/main/java/bd/mediwish/catalog/ImageLimitReachedException.java) | [`src/main/java/bd/mediwish/catalog/ImageLimitReachedException.java.md`](src/main/java/bd/mediwish/catalog/ImageLimitReachedException.java.md) |
| [`src/main/java/bd/mediwish/catalog/InvalidImageException.java`](../src/main/java/bd/mediwish/catalog/InvalidImageException.java) | [`src/main/java/bd/mediwish/catalog/InvalidImageException.java.md`](src/main/java/bd/mediwish/catalog/InvalidImageException.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImage.java`](../src/main/java/bd/mediwish/catalog/ProductImage.java) | [`src/main/java/bd/mediwish/catalog/ProductImage.java.md`](src/main/java/bd/mediwish/catalog/ProductImage.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageController.java`](../src/main/java/bd/mediwish/catalog/ProductImageController.java) | [`src/main/java/bd/mediwish/catalog/ProductImageController.java.md`](src/main/java/bd/mediwish/catalog/ProductImageController.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageInspector.java`](../src/main/java/bd/mediwish/catalog/ProductImageInspector.java) | [`src/main/java/bd/mediwish/catalog/ProductImageInspector.java.md`](src/main/java/bd/mediwish/catalog/ProductImageInspector.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageRepository.java`](../src/main/java/bd/mediwish/catalog/ProductImageRepository.java) | [`src/main/java/bd/mediwish/catalog/ProductImageRepository.java.md`](src/main/java/bd/mediwish/catalog/ProductImageRepository.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageRequests.java`](../src/main/java/bd/mediwish/catalog/ProductImageRequests.java) | [`src/main/java/bd/mediwish/catalog/ProductImageRequests.java.md`](src/main/java/bd/mediwish/catalog/ProductImageRequests.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageRules.java`](../src/main/java/bd/mediwish/catalog/ProductImageRules.java) | [`src/main/java/bd/mediwish/catalog/ProductImageRules.java.md`](src/main/java/bd/mediwish/catalog/ProductImageRules.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageService.java`](../src/main/java/bd/mediwish/catalog/ProductImageService.java) | [`src/main/java/bd/mediwish/catalog/ProductImageService.java.md`](src/main/java/bd/mediwish/catalog/ProductImageService.java.md) |
| [`src/main/java/bd/mediwish/catalog/ProductImageViews.java`](../src/main/java/bd/mediwish/catalog/ProductImageViews.java) | [`src/main/java/bd/mediwish/catalog/ProductImageViews.java.md`](src/main/java/bd/mediwish/catalog/ProductImageViews.java.md) |
| [`src/main/java/bd/mediwish/catalog/PublicProductImageController.java`](../src/main/java/bd/mediwish/catalog/PublicProductImageController.java) | [`src/main/java/bd/mediwish/catalog/PublicProductImageController.java.md`](src/main/java/bd/mediwish/catalog/PublicProductImageController.java.md) |
| [`src/main/java/bd/mediwish/storage/LocalObjectStorage.java`](../src/main/java/bd/mediwish/storage/LocalObjectStorage.java) | [`src/main/java/bd/mediwish/storage/LocalObjectStorage.java.md`](src/main/java/bd/mediwish/storage/LocalObjectStorage.java.md) |
| [`src/main/java/bd/mediwish/storage/ObjectConflictException.java`](../src/main/java/bd/mediwish/storage/ObjectConflictException.java) | [`src/main/java/bd/mediwish/storage/ObjectConflictException.java.md`](src/main/java/bd/mediwish/storage/ObjectConflictException.java.md) |
| [`src/main/java/bd/mediwish/storage/ObjectStorage.java`](../src/main/java/bd/mediwish/storage/ObjectStorage.java) | [`src/main/java/bd/mediwish/storage/ObjectStorage.java.md`](src/main/java/bd/mediwish/storage/ObjectStorage.java.md) |
| [`src/main/java/bd/mediwish/storage/StorageConfiguration.java`](../src/main/java/bd/mediwish/storage/StorageConfiguration.java) | [`src/main/java/bd/mediwish/storage/StorageConfiguration.java.md`](src/main/java/bd/mediwish/storage/StorageConfiguration.java.md) |
| [`src/main/java/bd/mediwish/storage/StorageProperties.java`](../src/main/java/bd/mediwish/storage/StorageProperties.java) | [`src/main/java/bd/mediwish/storage/StorageProperties.java.md`](src/main/java/bd/mediwish/storage/StorageProperties.java.md) |
| [`src/main/java/bd/mediwish/storage/StorageUnavailableException.java`](../src/main/java/bd/mediwish/storage/StorageUnavailableException.java) | [`src/main/java/bd/mediwish/storage/StorageUnavailableException.java.md`](src/main/java/bd/mediwish/storage/StorageUnavailableException.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageControllerTest.java`](../src/test/java/bd/mediwish/catalog/ProductImageControllerTest.java) | [`src/test/java/bd/mediwish/catalog/ProductImageControllerTest.java.md`](src/test/java/bd/mediwish/catalog/ProductImageControllerTest.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageInspectorTest.java`](../src/test/java/bd/mediwish/catalog/ProductImageInspectorTest.java) | [`src/test/java/bd/mediwish/catalog/ProductImageInspectorTest.java.md`](src/test/java/bd/mediwish/catalog/ProductImageInspectorTest.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageMigrationIT.java`](../src/test/java/bd/mediwish/catalog/ProductImageMigrationIT.java) | [`src/test/java/bd/mediwish/catalog/ProductImageMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/ProductImageMigrationIT.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageRequestsTest.java`](../src/test/java/bd/mediwish/catalog/ProductImageRequestsTest.java) | [`src/test/java/bd/mediwish/catalog/ProductImageRequestsTest.java.md`](src/test/java/bd/mediwish/catalog/ProductImageRequestsTest.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageRulesTest.java`](../src/test/java/bd/mediwish/catalog/ProductImageRulesTest.java) | [`src/test/java/bd/mediwish/catalog/ProductImageRulesTest.java.md`](src/test/java/bd/mediwish/catalog/ProductImageRulesTest.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java`](../src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java) | [`src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java.md`](src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageTestApi.java`](../src/test/java/bd/mediwish/catalog/ProductImageTestApi.java) | [`src/test/java/bd/mediwish/catalog/ProductImageTestApi.java.md`](src/test/java/bd/mediwish/catalog/ProductImageTestApi.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImagesIT.java`](../src/test/java/bd/mediwish/catalog/ProductImagesIT.java) | [`src/test/java/bd/mediwish/catalog/ProductImagesIT.java.md`](src/test/java/bd/mediwish/catalog/ProductImagesIT.java.md) |
| [`src/test/java/bd/mediwish/catalog/PublicProductImageControllerTest.java`](../src/test/java/bd/mediwish/catalog/PublicProductImageControllerTest.java) | [`src/test/java/bd/mediwish/catalog/PublicProductImageControllerTest.java.md`](src/test/java/bd/mediwish/catalog/PublicProductImageControllerTest.java.md) |
| [`src/test/java/bd/mediwish/storage/LocalObjectStorageTest.java`](../src/test/java/bd/mediwish/storage/LocalObjectStorageTest.java) | [`src/test/java/bd/mediwish/storage/LocalObjectStorageTest.java.md`](src/test/java/bd/mediwish/storage/LocalObjectStorageTest.java.md) |
| [`src/test/java/bd/mediwish/storage/StorageConfigurationTest.java`](../src/test/java/bd/mediwish/storage/StorageConfigurationTest.java) | [`src/test/java/bd/mediwish/storage/StorageConfigurationTest.java.md`](src/test/java/bd/mediwish/storage/StorageConfigurationTest.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageRegressionIT.java`](../src/test/java/bd/mediwish/catalog/ProductImageRegressionIT.java) | [`src/test/java/bd/mediwish/catalog/ProductImageRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/ProductImageRegressionIT.java.md) |
| [`src/test/java/bd/mediwish/catalog/ConcurrentProductImageIT.java`](../src/test/java/bd/mediwish/catalog/ConcurrentProductImageIT.java) | [`src/test/java/bd/mediwish/catalog/ConcurrentProductImageIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentProductImageIT.java.md) |
| [`src/test/java/bd/mediwish/catalog/ProductImageQueriesIT.java`](../src/test/java/bd/mediwish/catalog/ProductImageQueriesIT.java) | [`src/test/java/bd/mediwish/catalog/ProductImageQueriesIT.java.md`](src/test/java/bd/mediwish/catalog/ProductImageQueriesIT.java.md) |

Product image uploads claim their image identity with a PostgreSQL transaction-scoped advisory lock before the authoritative replay check. Cross-Product and cross-instance uploads cannot recreate a retired public identity; the concurrency regression observes the real database lock queue, rejects the contender, and verifies retired replay and public takedown.
Upload command fields must originate in singleton plain multipart body parts; query parameters cannot supply a missing id, alt text or replacement intent. Real HTTP regressions require bounded rejection without row/object writes and retain valid Unicode text uploads.
## Ticket 16 acceptance tests

Implemented Discount behavior passed final native, compatibility, concurrency and cumulative browser verification. See [coverage and verification evidence](ticket-16-e2e.md) for actual results, guarded commands, historical test-first preparation and deferred boundaries. Shared request dates, complete history and deterministic duplicate-command races remain covered.

| Source | Documentation |
| --- | --- |
| [src/test/java/bd/mediwish/catalog/CatalogTestApi.java](../src/test/java/bd/mediwish/catalog/CatalogTestApi.java) | [src/test/java/bd/mediwish/catalog/CatalogTestApi.java.md](src/test/java/bd/mediwish/catalog/CatalogTestApi.java.md) |
| [src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java](../src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java) | [src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java.md](src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java.md) |
| [src/test/java/bd/mediwish/catalog/DiscountCalendarTest.java](../src/test/java/bd/mediwish/catalog/DiscountCalendarTest.java) | [src/test/java/bd/mediwish/catalog/DiscountCalendarTest.java.md](src/test/java/bd/mediwish/catalog/DiscountCalendarTest.java.md) |
| [src/test/java/bd/mediwish/catalog/DiscountMigrationIT.java](../src/test/java/bd/mediwish/catalog/DiscountMigrationIT.java) | [src/test/java/bd/mediwish/catalog/DiscountMigrationIT.java.md](src/test/java/bd/mediwish/catalog/DiscountMigrationIT.java.md) |
| [src/test/java/bd/mediwish/catalog/DiscountQueriesIT.java](../src/test/java/bd/mediwish/catalog/DiscountQueriesIT.java) | [src/test/java/bd/mediwish/catalog/DiscountQueriesIT.java.md](src/test/java/bd/mediwish/catalog/DiscountQueriesIT.java.md) |
| [src/test/java/bd/mediwish/catalog/DiscountRegressionIT.java](../src/test/java/bd/mediwish/catalog/DiscountRegressionIT.java) | [src/test/java/bd/mediwish/catalog/DiscountRegressionIT.java.md](src/test/java/bd/mediwish/catalog/DiscountRegressionIT.java.md) |
| [src/test/java/bd/mediwish/catalog/DiscountTestApi.java](../src/test/java/bd/mediwish/catalog/DiscountTestApi.java) | [src/test/java/bd/mediwish/catalog/DiscountTestApi.java.md](src/test/java/bd/mediwish/catalog/DiscountTestApi.java.md) |
| [src/test/java/bd/mediwish/catalog/DiscountTestApiTest.java](../src/test/java/bd/mediwish/catalog/DiscountTestApiTest.java) | [src/test/java/bd/mediwish/catalog/DiscountTestApiTest.java.md](src/test/java/bd/mediwish/catalog/DiscountTestApiTest.java.md) |
| [src/test/java/bd/mediwish/catalog/EffectivePriceTest.java](../src/test/java/bd/mediwish/catalog/EffectivePriceTest.java) | [src/test/java/bd/mediwish/catalog/EffectivePriceTest.java.md](src/test/java/bd/mediwish/catalog/EffectivePriceTest.java.md) |
| [src/test/java/bd/mediwish/catalog/MovableDiscountCalendar.java](../src/test/java/bd/mediwish/catalog/MovableDiscountCalendar.java) | [src/test/java/bd/mediwish/catalog/MovableDiscountCalendar.java.md](src/test/java/bd/mediwish/catalog/MovableDiscountCalendar.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicPriceIT.java](../src/test/java/bd/mediwish/catalog/PublicPriceIT.java) | [src/test/java/bd/mediwish/catalog/PublicPriceIT.java.md](src/test/java/bd/mediwish/catalog/PublicPriceIT.java.md) |
| [src/test/java/bd/mediwish/catalog/StaffDiscountIT.java](../src/test/java/bd/mediwish/catalog/StaffDiscountIT.java) | [src/test/java/bd/mediwish/catalog/StaffDiscountIT.java.md](src/test/java/bd/mediwish/catalog/StaffDiscountIT.java.md) |

## Ticket 16 discount implementation

| Documentation | Source |
| --- | --- |
| [CurrentPrices.java.md](src/main/java/bd/mediwish/catalog/CurrentPrices.java.md) | src/main/java/bd/mediwish/catalog/CurrentPrices.java |
| [Discount.java.md](src/main/java/bd/mediwish/catalog/Discount.java.md) | src/main/java/bd/mediwish/catalog/Discount.java |
| [DiscountCalendar.java.md](src/main/java/bd/mediwish/catalog/DiscountCalendar.java.md) | src/main/java/bd/mediwish/catalog/DiscountCalendar.java |
| [DiscountChange.java.md](src/main/java/bd/mediwish/catalog/DiscountChange.java.md) | src/main/java/bd/mediwish/catalog/DiscountChange.java |
| [DiscountChangeRepository.java.md](src/main/java/bd/mediwish/catalog/DiscountChangeRepository.java.md) | src/main/java/bd/mediwish/catalog/DiscountChangeRepository.java |
| [DiscountChangeType.java.md](src/main/java/bd/mediwish/catalog/DiscountChangeType.java.md) | src/main/java/bd/mediwish/catalog/DiscountChangeType.java |
| [DiscountController.java.md](src/main/java/bd/mediwish/catalog/DiscountController.java.md) | src/main/java/bd/mediwish/catalog/DiscountController.java |
| [DiscountEndedException.java.md](src/main/java/bd/mediwish/catalog/DiscountEndedException.java.md) | src/main/java/bd/mediwish/catalog/DiscountEndedException.java |
| [DiscountExceedsPriceException.java.md](src/main/java/bd/mediwish/catalog/DiscountExceedsPriceException.java.md) | src/main/java/bd/mediwish/catalog/DiscountExceedsPriceException.java |
| [DiscountHistory.java.md](src/main/java/bd/mediwish/catalog/DiscountHistory.java.md) | src/main/java/bd/mediwish/catalog/DiscountHistory.java |
| [DiscountKind.java.md](src/main/java/bd/mediwish/catalog/DiscountKind.java.md) | src/main/java/bd/mediwish/catalog/DiscountKind.java |
| [DiscountRepository.java.md](src/main/java/bd/mediwish/catalog/DiscountRepository.java.md) | src/main/java/bd/mediwish/catalog/DiscountRepository.java |
| [DiscountRequests.java.md](src/main/java/bd/mediwish/catalog/DiscountRequests.java.md) | src/main/java/bd/mediwish/catalog/DiscountRequests.java |
| [DiscountRules.java.md](src/main/java/bd/mediwish/catalog/DiscountRules.java.md) | src/main/java/bd/mediwish/catalog/DiscountRules.java |
| [DiscountService.java.md](src/main/java/bd/mediwish/catalog/DiscountService.java.md) | src/main/java/bd/mediwish/catalog/DiscountService.java |
| [DiscountStatus.java.md](src/main/java/bd/mediwish/catalog/DiscountStatus.java.md) | src/main/java/bd/mediwish/catalog/DiscountStatus.java |
| [DiscountTargetType.java.md](src/main/java/bd/mediwish/catalog/DiscountTargetType.java.md) | src/main/java/bd/mediwish/catalog/DiscountTargetType.java |
| [DiscountViews.java.md](src/main/java/bd/mediwish/catalog/DiscountViews.java.md) | src/main/java/bd/mediwish/catalog/DiscountViews.java |
| [EffectivePrice.java.md](src/main/java/bd/mediwish/catalog/EffectivePrice.java.md) | src/main/java/bd/mediwish/catalog/EffectivePrice.java |
| [PriceCalculator.java.md](src/main/java/bd/mediwish/catalog/PriceCalculator.java.md) | src/main/java/bd/mediwish/catalog/PriceCalculator.java |
| [PublicPriceController.java.md](src/main/java/bd/mediwish/catalog/PublicPriceController.java.md) | src/main/java/bd/mediwish/catalog/PublicPriceController.java |
| [DiscountControllerTest.java.md](src/test/java/bd/mediwish/catalog/DiscountControllerTest.java.md) | src/test/java/bd/mediwish/catalog/DiscountControllerTest.java |
| [DiscountHistoryTest.java.md](src/test/java/bd/mediwish/catalog/DiscountHistoryTest.java.md) | src/test/java/bd/mediwish/catalog/DiscountHistoryTest.java |
| [DiscountRulesTest.java.md](src/test/java/bd/mediwish/catalog/DiscountRulesTest.java.md) | src/test/java/bd/mediwish/catalog/DiscountRulesTest.java |
| [DiscountServiceTest.java.md](src/test/java/bd/mediwish/catalog/DiscountServiceTest.java.md) | src/test/java/bd/mediwish/catalog/DiscountServiceTest.java |
| [PriceCalculatorTest.java.md](src/test/java/bd/mediwish/catalog/PriceCalculatorTest.java.md) | src/test/java/bd/mediwish/catalog/PriceCalculatorTest.java |
| [PublicPriceControllerTest.java.md](src/test/java/bd/mediwish/catalog/PublicPriceControllerTest.java.md) | src/test/java/bd/mediwish/catalog/PublicPriceControllerTest.java |
| [DiscountSecurityTest.java.md](src/test/java/bd/mediwish/web/DiscountSecurityTest.java.md) | src/test/java/bd/mediwish/web/DiscountSecurityTest.java |

Ticket 16 review corrections: [calculator contract and examples](src/main/java/bd/mediwish/catalog/PriceCalculator.java.md), [typed target-name lookup](src/main/java/bd/mediwish/catalog/DiscountService.java.md), [shared-UUID API regression](src/test/java/bd/mediwish/catalog/DiscountQueriesIT.java.md), [immutable snapshot contract](src/main/java/bd/mediwish/catalog/EffectivePrice.java.md), and [derived history contract](src/main/java/bd/mediwish/catalog/DiscountHistory.java.md).

Review verification on 2026-10-14 at HEAD 34e3240 plus the uncommitted backend review fixes: mvnw.cmd -o verify passed 894 unit tests and 254 integration tests; the optional DependencyCompatibilityIT was skipped by the default profile (255 integration cases total, zero failures/errors). The dedicated compatibility profile was not rerun in this review. The backend source remained unchanged through final verification on 2026-10-15. The disposable database role was removed and the owned PostgreSQL server stopped. Temporary review execution logs are removed at the user's request.
Ticket 12 saved delivery addresses:

| Source | Documentation |
| --- | --- |
| src/main/java/bd/mediwish/address/AddressBookController.java | [AddressBookController.java](src/main/java/bd/mediwish/address/AddressBookController.java.md) |
| src/main/java/bd/mediwish/address/AddressBookFullException.java | [AddressBookFullException.java](src/main/java/bd/mediwish/address/AddressBookFullException.java.md) |
| src/main/java/bd/mediwish/address/AddressBookService.java | [AddressBookService.java](src/main/java/bd/mediwish/address/AddressBookService.java.md) |
| src/main/java/bd/mediwish/address/AddressBookView.java | [AddressBookView.java](src/main/java/bd/mediwish/address/AddressBookView.java.md) |
| src/main/java/bd/mediwish/address/AddressChangeCalendar.java | [AddressChangeCalendar.java](src/main/java/bd/mediwish/address/AddressChangeCalendar.java.md) |
| src/main/java/bd/mediwish/address/AddressChangeLimitException.java | [AddressChangeLimitException.java](src/main/java/bd/mediwish/address/AddressChangeLimitException.java.md) |
| src/main/java/bd/mediwish/address/AddressFields.java | [AddressFields.java](src/main/java/bd/mediwish/address/AddressFields.java.md) |
| src/main/java/bd/mediwish/address/AddressIdConflictException.java | [AddressIdConflictException.java](src/main/java/bd/mediwish/address/AddressIdConflictException.java.md) |
| src/main/java/bd/mediwish/address/AddressNotFoundException.java | [AddressNotFoundException.java](src/main/java/bd/mediwish/address/AddressNotFoundException.java.md) |
| src/main/java/bd/mediwish/address/AddressRules.java | [AddressRules.java](src/main/java/bd/mediwish/address/AddressRules.java.md) |
| src/main/java/bd/mediwish/address/InvalidAddressException.java | [InvalidAddressException.java](src/main/java/bd/mediwish/address/InvalidAddressException.java.md) |
| src/main/java/bd/mediwish/address/SavedAddress.java | [SavedAddress.java](src/main/java/bd/mediwish/address/SavedAddress.java.md) |
| src/main/java/bd/mediwish/address/SavedAddressRepository.java | [SavedAddressRepository.java](src/main/java/bd/mediwish/address/SavedAddressRepository.java.md) |
| src/test/java/bd/mediwish/address/AddressRulesTest.java | [address/AddressRulesTest.java](src/test/java/bd/mediwish/address/AddressRulesTest.java.md) |
| src/test/java/bd/mediwish/address/AddressBookServiceTest.java | [address/AddressBookServiceTest.java](src/test/java/bd/mediwish/address/AddressBookServiceTest.java.md) |
| src/test/java/bd/mediwish/web/AddressBookControllerTest.java | [web/AddressBookControllerTest.java](src/test/java/bd/mediwish/web/AddressBookControllerTest.java.md) |
- [src/test/java/bd/mediwish/auth/AddressBookIT.java](src/test/java/bd/mediwish/auth/AddressBookIT.java.md)
- [src/test/java/bd/mediwish/auth/AddressBookPermissionIT.java](src/test/java/bd/mediwish/auth/AddressBookPermissionIT.java.md)
- [src/test/java/bd/mediwish/auth/AddressBookRegressionIT.java](src/test/java/bd/mediwish/auth/AddressBookRegressionIT.java.md)
- [src/test/java/bd/mediwish/auth/AddressBookRestartIT.java](src/test/java/bd/mediwish/auth/AddressBookRestartIT.java.md)
- [src/test/java/bd/mediwish/auth/AddressBookUnicodeIT.java](src/test/java/bd/mediwish/auth/AddressBookUnicodeIT.java.md)
- [src/test/java/bd/mediwish/auth/AddressChangeLimitIT.java](src/test/java/bd/mediwish/auth/AddressChangeLimitIT.java.md)
- [src/test/java/bd/mediwish/auth/ConcurrentAddressBookIT.java](src/test/java/bd/mediwish/auth/ConcurrentAddressBookIT.java.md)
- [src/test/java/bd/mediwish/address/AddressMigrationIT.java](src/test/java/bd/mediwish/address/AddressMigrationIT.java.md) — compares all pre-existing User and session fields across the address upgrade.
- [src/test/java/bd/mediwish/address/MovableAddressChangeCalendar.java](src/test/java/bd/mediwish/address/MovableAddressChangeCalendar.java.md)

## Tickets 12, 15 and 16 integration

[Integrated backend evidence](integration-12-15-16.md) records the tested combined revisions, preserved shared contracts, fresh normal/compatibility results, five concurrency repetitions, the earlier interrupted run and completed frontend/runtime cleanup gates.

## Current-password confirmation and contact changes

| Source | Documentation |
| --- | --- |
| `CurrentPasswordConfirmationTest.java` | [CurrentPasswordConfirmationTest](src/test/java/bd/mediwish/auth/CurrentPasswordConfirmationTest.java.md) |
| `CurrentPasswordAttemptLimitTest.java` | [CurrentPasswordAttemptLimitTest](src/test/java/bd/mediwish/auth/CurrentPasswordAttemptLimitTest.java.md) |
| `ContactChangeSecurityTest.java` | [ContactChangeSecurityTest](src/test/java/bd/mediwish/auth/ContactChangeSecurityTest.java.md) |
| `ContactChangeIT.java` | [ContactChangeIT](src/test/java/bd/mediwish/auth/ContactChangeIT.java.md) |
| `ContactChangeRegressionIT.java` | [ContactChangeRegressionIT](src/test/java/bd/mediwish/auth/ContactChangeRegressionIT.java.md) |
| `ConcurrentContactChangeIT.java` | [ConcurrentContactChangeIT](src/test/java/bd/mediwish/auth/ConcurrentContactChangeIT.java.md) |
| `PasswordPolicyTest.java` | [PasswordPolicyTest](src/test/java/bd/mediwish/user/PasswordPolicyTest.java.md) |

## Ticket 17 public catalog reads and acceptance tests

The public read model maps only listable Categories and active priced Products; page `PublicCatalogImage` values and current prices are fetched in batches inside read-only repeatable-read transactions. Backend query-count, HTTP contract and regression coverage is listed below; see [coverage and targeting](ticket-17-e2e.md).

| Source | Documentation |
| --- | --- |
| [src/test/java/bd/mediwish/catalog/PublicCatalogIT.java](../src/test/java/bd/mediwish/catalog/PublicCatalogIT.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogIT.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogIT.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicCatalogController.java](../src/main/java/bd/mediwish/catalog/PublicCatalogController.java) | [src/main/java/bd/mediwish/catalog/PublicCatalogController.java.md](src/main/java/bd/mediwish/catalog/PublicCatalogController.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java](../src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java](../src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogViewsTest.java](../src/test/java/bd/mediwish/catalog/PublicCatalogViewsTest.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogViewsTest.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogViewsTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogReadIT.java](../src/test/java/bd/mediwish/catalog/PublicCatalogReadIT.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogReadIT.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogReadIT.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogRegressionIT.java](../src/test/java/bd/mediwish/catalog/PublicCatalogRegressionIT.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogRegressionIT.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogRegressionIT.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogQueriesIT.java](../src/test/java/bd/mediwish/catalog/PublicCatalogQueriesIT.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogQueriesIT.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogQueriesIT.java.md) |

Ticket 17 critical review: [backend findings and verification boundaries](ticket-17-e2e.md#critical-review-2026-10-1718), including exact concurrent card prices and guaranteed observations of both activation states. This historical review preceded the production implementation; [current backend verification](ticket-17-e2e.md#verification) records 999 unit and 348 integration passes including compatibility on 2026-10-20 at `c63359c` plus the uncommitted implementation, with all 16 public catalog integration tests passing.

Ticket 17 additional review: [backend rounds 6-8 and compilation boundary](ticket-17-e2e.md#additional-critical-review-2026-10-19), including gallery/card projection after staff image reordering. Current query checks measure bounded page/detail/category costs of 5/3/1 statements and payloads of 23,034/7,412 bytes; the [query-test mirror](src/test/java/bd/mediwish/catalog/PublicCatalogQueriesIT.java.md) explains the total-statement assertion boundary.

Ticket 17 final local verification (2026-10-21): [current acceptance report](ticket-17-e2e.md) records the clean cumulative candidate and completed child tasks; parent closure still requires Tickets 15 and 16 to be done.

[Tickets 05, 09 and 17 integration evidence](integration-05-09-17.md) (historical; its MFA and email-code parts were later removed) records completed backend, live-client, cumulative browser, smoke, demonstrations and 12 subsequent in-app browser checks, verified-contact notices and preserved migration history. Final cleanup and evidence inspection passed; the guarded local promotion manifest records the resulting dev revision.

## Ticket 18 homepage offers

`GET /api/discounted-products` returns up to 5 public Product cards whose current price applies a Discount today, biggest saving percentage first (`{"items":[]}` when none). Candidates come from one query, `CurrentPrices` decides the applied Discount, ranking and the cap happen in Java; no schema change and no cache. Acceptance coverage, verification and limitations: [Ticket 18 backend acceptance tests](ticket-18-e2e.md).

| Source | Documentation |
| --- | --- |
| [src/main/java/bd/mediwish/catalog/ProductRepository.java](../src/main/java/bd/mediwish/catalog/ProductRepository.java) | [src/main/java/bd/mediwish/catalog/ProductRepository.java.md](src/main/java/bd/mediwish/catalog/ProductRepository.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicCatalogViews.java](../src/main/java/bd/mediwish/catalog/PublicCatalogViews.java) | [src/main/java/bd/mediwish/catalog/PublicCatalogViews.java.md](src/main/java/bd/mediwish/catalog/PublicCatalogViews.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicCatalogService.java](../src/main/java/bd/mediwish/catalog/PublicCatalogService.java) | [src/main/java/bd/mediwish/catalog/PublicCatalogService.java.md](src/main/java/bd/mediwish/catalog/PublicCatalogService.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicCatalogController.java](../src/main/java/bd/mediwish/catalog/PublicCatalogController.java) | [src/main/java/bd/mediwish/catalog/PublicCatalogController.java.md](src/main/java/bd/mediwish/catalog/PublicCatalogController.java.md) |
| [src/main/java/bd/mediwish/web/SecurityConfiguration.java](../src/main/java/bd/mediwish/web/SecurityConfiguration.java) | [src/main/java/bd/mediwish/web/SecurityConfiguration.java.md](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java](../src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogServiceTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java](../src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java) | [src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java.md](src/test/java/bd/mediwish/catalog/PublicCatalogControllerTest.java.md) |
| [src/test/java/bd/mediwish/web/SecurityConfigurationTest.java](../src/test/java/bd/mediwish/web/SecurityConfigurationTest.java) | [src/test/java/bd/mediwish/web/SecurityConfigurationTest.java.md](src/test/java/bd/mediwish/web/SecurityConfigurationTest.java.md) |
| [src/test/java/bd/mediwish/web/CatalogSecurityTest.java](../src/test/java/bd/mediwish/web/CatalogSecurityTest.java) | [src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java](../src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java) | [src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java.md](src/test/java/bd/mediwish/catalog/PublicDiscountedProductsIT.java.md) |

## Ticket 19 Product search

Test-first acceptance for the public typo-tolerant search `POST /api/products/search` and changeset `021-search-trigram-extension`; see [coverage and targeting](ticket-19-e2e.md).

| Source | Documentation |
| --- | --- |
| [src/test/java/bd/mediwish/catalog/PublicSearchIT.java](../src/test/java/bd/mediwish/catalog/PublicSearchIT.java) | [src/test/java/bd/mediwish/catalog/PublicSearchIT.java.md](src/test/java/bd/mediwish/catalog/PublicSearchIT.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java](../src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java) | [src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java.md](src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicSearchRegressionIT.java](../src/test/java/bd/mediwish/catalog/PublicSearchRegressionIT.java) | [src/test/java/bd/mediwish/catalog/PublicSearchRegressionIT.java.md](src/test/java/bd/mediwish/catalog/PublicSearchRegressionIT.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicSearchQueriesIT.java](../src/test/java/bd/mediwish/catalog/PublicSearchQueriesIT.java) | [src/test/java/bd/mediwish/catalog/PublicSearchQueriesIT.java.md](src/test/java/bd/mediwish/catalog/PublicSearchQueriesIT.java.md) |
| [src/test/java/bd/mediwish/catalog/SearchMigrationIT.java](../src/test/java/bd/mediwish/catalog/SearchMigrationIT.java) | [src/test/java/bd/mediwish/catalog/SearchMigrationIT.java.md](src/test/java/bd/mediwish/catalog/SearchMigrationIT.java.md) |
| [src/test/java/bd/mediwish/catalog/SearchCatalogFixture.java](../src/test/java/bd/mediwish/catalog/SearchCatalogFixture.java) | [src/test/java/bd/mediwish/catalog/SearchCatalogFixture.java.md](src/test/java/bd/mediwish/catalog/SearchCatalogFixture.java.md) |
| [src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java](../src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java) | [src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java.md](src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicSearchController.java](../src/main/java/bd/mediwish/catalog/PublicSearchController.java) | [src/main/java/bd/mediwish/catalog/PublicSearchController.java.md](src/main/java/bd/mediwish/catalog/PublicSearchController.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicSearchService.java](../src/main/java/bd/mediwish/catalog/PublicSearchService.java) | [src/main/java/bd/mediwish/catalog/PublicSearchService.java.md](src/main/java/bd/mediwish/catalog/PublicSearchService.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicSearchRequests.java](../src/main/java/bd/mediwish/catalog/PublicSearchRequests.java) | [src/main/java/bd/mediwish/catalog/PublicSearchRequests.java.md](src/main/java/bd/mediwish/catalog/PublicSearchRequests.java.md) |
| [src/main/java/bd/mediwish/catalog/PublicSearchViews.java](../src/main/java/bd/mediwish/catalog/PublicSearchViews.java) | [src/main/java/bd/mediwish/catalog/PublicSearchViews.java.md](src/main/java/bd/mediwish/catalog/PublicSearchViews.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java](../src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java) | [src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java.md](src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicSearchServiceTest.java](../src/test/java/bd/mediwish/catalog/PublicSearchServiceTest.java) | [src/test/java/bd/mediwish/catalog/PublicSearchServiceTest.java.md](src/test/java/bd/mediwish/catalog/PublicSearchServiceTest.java.md) |
| [src/test/java/bd/mediwish/catalog/PublicSearchControllerTest.java](../src/test/java/bd/mediwish/catalog/PublicSearchControllerTest.java) | [src/test/java/bd/mediwish/catalog/PublicSearchControllerTest.java.md](src/test/java/bd/mediwish/catalog/PublicSearchControllerTest.java.md) |

Changed for Ticket 19 (sections appended to the existing mirrors): [ProductRepository](src/main/java/bd/mediwish/catalog/ProductRepository.java.md) (search queries), [PublicCatalogService](src/main/java/bd/mediwish/catalog/PublicCatalogService.java.md) (`card` package-private), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`PUBLIC_PRODUCT_SEARCH`), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (changeset `021`), [CatalogSecurityTest](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md), [TestDatabase](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md) (`,public` search path and `pg_trgm` fail-fast), [TestDatabaseGuardTest](src/test/java/bd/mediwish/testsupport/TestDatabaseGuardTest.java.md), [CatalogTestApiTest](src/test/java/bd/mediwish/catalog/CatalogTestApiTest.java.md), [db-architecture](db-architecture.md#ticket-19-search-extension) and [code-architecture](code-architecture.md#ticket-19-search-boundary).

## Ticket 13 Admin profile core

- [AdminProfileRules.java](src/main/java/bd/mediwish/admin/AdminProfileRules.java.md)
- [ProfileFilter.java](src/main/java/bd/mediwish/admin/ProfileFilter.java.md)
- [ProfileSummary.java](src/main/java/bd/mediwish/admin/ProfileSummary.java.md)
- [ProfilePage.java](src/main/java/bd/mediwish/admin/ProfilePage.java.md)
- [ProfileRow.java](src/main/java/bd/mediwish/admin/ProfileRow.java.md)
- [ProfileDetail.java](src/main/java/bd/mediwish/admin/ProfileDetail.java.md)
- [ProfileAddress.java](src/main/java/bd/mediwish/admin/ProfileAddress.java.md)
- [AdminProfileAccess.java](src/main/java/bd/mediwish/admin/AdminProfileAccess.java.md)
- [AdminProfileAccessRepository.java](src/main/java/bd/mediwish/admin/AdminProfileAccessRepository.java.md)
- [AdminProfileReadRepository.java](src/main/java/bd/mediwish/admin/AdminProfileReadRepository.java.md)
- [AdminProfileService.java](src/main/java/bd/mediwish/admin/AdminProfileService.java.md)
- [AdminProfileRulesTest.java](src/test/java/bd/mediwish/admin/AdminProfileRulesTest.java.md)
- [AdminProfileServiceTest.java](src/test/java/bd/mediwish/admin/AdminProfileServiceTest.java.md)
- [AdminProfileReadIT.java](src/test/java/bd/mediwish/auth/AdminProfileReadIT.java.md)

## Ticket 13 HTTP boundary

| File | Documentation |
| --- | --- |
| Admin profile controller | [`AdminProfileController.java.md`](src/main/java/bd/mediwish/admin/AdminProfileController.java.md) |
| Controller contract units | [`AdminProfileControllerTest.java.md`](src/test/java/bd/mediwish/admin/AdminProfileControllerTest.java.md) |
| Production profile authorization chain | [`AdminProfileSecurityTest.java.md`](src/test/java/bd/mediwish/web/AdminProfileSecurityTest.java.md) |

The existing SecurityConfiguration mirror records the explicit matchers and post-authorization search body limit. Existing role-management endpoints retain their contract.

## Ticket 13 live integration and database contracts

| Boundary | Documentation |
| --- | --- |
| Real route mappings, filters, projections and failed commit | [`AdminProfileIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfileIT.java.md) |
| Actor and guessed-identifier denials | [`AdminProfilePermissionIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfilePermissionIT.java.md) |
| Exact access metadata | [`AdminProfileAuditIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfileAuditIT.java.md) |
| UTF8 round-trip | [`AdminProfileUnicodeIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfileUnicodeIT.java.md) |
| Actual SQL data/writes allow-list | [`AdminProfileSchemaGuardIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfileSchemaGuardIT.java.md) |
| Fresh/upgrade schema, constraints and retained audit identity | [`AdminProfileMigrationIT.java.md`](src/test/java/bd/mediwish/admin/AdminProfileMigrationIT.java.md) |

The existing AuthApi mirror documents the three body-only profile-search/detail helpers. SQL and fixture assertions run against an isolated PostgreSQL schema; final cumulative verification remains separate.

| Ticket 13 resource boundary | Documentation |
| --- | --- |
| Constant request-wide query counts and bounded payloads | [`AdminProfilePerformanceIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfilePerformanceIT.java.md) |
| Revocation, deletion, hostile requests and state tripwire | [`AdminProfileRegressionIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfileRegressionIT.java.md) |
| Concurrent read audits, owner-edit consistency and restart | [`AdminProfileRecoveryIT.java.md`](src/test/java/bd/mediwish/auth/AdminProfileRecoveryIT.java.md) |

Ticket 13 original acceptance at 505299c plus the pre-review working snapshot (2026-10-25/26): default 1,230 units passed and 477 integration entries ran (476 passed, one expected compatibility-only skip); full compatibility 1,230 units and all 477 integrations passed with no skips. Focused profile 43, role-management 33 and owner-profile/address 63 cases passed, including UTF8. Both independent review axes found zero actionable issues. All task-owned roles/schemas and processes were released; no commit/merge.

Latest [implementation review](<D:/Web Dev/medi-wish-bd/.scratch/launch-reconciliation/ticket-drafts/13 - View full Customer profiles with Admin-only authorization/evidence/2026-10-26-t13-implementation-review-loops.md>) on 2026-10-26: all 1,230 backend units and 138 affected PostgreSQL integrations passed. The frontend sign-out correction changed no backend implementation. Full compatibility and cumulative integration suites were not rerun for that correction; the preceding counts describe the original acceptance snapshot.

## Ticket 21 catalog import

| File | Documentation |
| --- | --- |
| CatalogImport.java | [`CatalogImport.java.md`](src/main/java/bd/mediwish/catalog/CatalogImport.java.md) |
| CatalogImportReport.java | [`CatalogImportReport.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportReport.java.md) |
| CatalogImportRepository.java | [`CatalogImportRepository.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportRepository.java.md) |
| CatalogImportRules.java | [`CatalogImportRules.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportRules.java.md) |
| CatalogImportService.java | [`CatalogImportService.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportService.java.md) |
| CsvSheetReader.java | [`CsvSheetReader.java.md`](src/main/java/bd/mediwish/catalog/CsvSheetReader.java.md) |
| XlsxSheetReader.java | [`XlsxSheetReader.java.md`](src/main/java/bd/mediwish/catalog/XlsxSheetReader.java.md) |
| ImportSheet.java | [`ImportSheet.java.md`](src/main/java/bd/mediwish/catalog/ImportSheet.java.md) |
| InvalidImportFileException.java | [`InvalidImportFileException.java.md`](src/main/java/bd/mediwish/catalog/InvalidImportFileException.java.md) |
| ImportColumnsInvalidException.java | [`ImportColumnsInvalidException.java.md`](src/main/java/bd/mediwish/catalog/ImportColumnsInvalidException.java.md) |
| ImportTooManyRowsException.java | [`ImportTooManyRowsException.java.md`](src/main/java/bd/mediwish/catalog/ImportTooManyRowsException.java.md) |
| ImportAlreadyAppliedException.java | [`ImportAlreadyAppliedException.java.md`](src/main/java/bd/mediwish/catalog/ImportAlreadyAppliedException.java.md) |
| CatalogImportRulesTest.java | [`CatalogImportRulesTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportRulesTest.java.md) |
| CatalogImportServiceTest.java | [`CatalogImportServiceTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportServiceTest.java.md) |
| CsvSheetReaderTest.java | [`CsvSheetReaderTest.java.md`](src/test/java/bd/mediwish/catalog/CsvSheetReaderTest.java.md) |
| XlsxSheetReaderTest.java | [`XlsxSheetReaderTest.java.md`](src/test/java/bd/mediwish/catalog/XlsxSheetReaderTest.java.md) |
| ImportFixtures.java | [`ImportFixtures.java.md`](src/test/java/bd/mediwish/catalog/ImportFixtures.java.md) |
| CatalogImportMigrationIT.java | [`CatalogImportMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportMigrationIT.java.md) |
| CatalogImportController.java | [`CatalogImportController.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportController.java.md) |
| CatalogImportControllerTest.java | [`CatalogImportControllerTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportControllerTest.java.md) |
| CatalogImportTestApi.java | [`CatalogImportTestApi.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportTestApi.java.md) |
| StaffCatalogImportIT.java | [`StaffCatalogImportIT.java.md`](src/test/java/bd/mediwish/catalog/StaffCatalogImportIT.java.md) |
| CatalogImportRegressionIT.java | [`CatalogImportRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportRegressionIT.java.md) |
| ConcurrentCatalogImportIT.java | [`ConcurrentCatalogImportIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentCatalogImportIT.java.md) |
| CatalogImportQueriesIT.java | [`CatalogImportQueriesIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportQueriesIT.java.md) |

The [pom](pom.xml.md), [changelog](src/main/resources/db/changelog/db.changelog-master.yaml.md), [database architecture](db-architecture.md) and [code architecture](code-architecture.md) pages record the two reader libraries, changeset `021-catalog-imports` and the import flow. The API wiring also updates the [security configuration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [API error](src/main/java/bd/mediwish/web/ApiError.java.md), [exception handler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) and [messages](src/main/resources/messages.properties.md) pages and their test pages. Acceptance coverage and how to run it: [ticket-21-e2e.md](ticket-21-e2e.md).

## Ticket 22: catalog export

Admin and Moderator download every Product matching the staff Products list filters as CSV or XLSX from `GET /api/staff/products/export` (tasks T2 and T4). The file holds the 15 stored catalog columns only; derived prices are Ticket 22.01. There is no row cap: reads are 500-Product batches in one repeatable-read snapshot, written to a temporary file that is deleted after sending. No schema change, so [`db-architecture.md`](db-architecture.md) is unchanged; no migration, audit table, error code, configuration property or log statement is added.

| Boundary | Documentation |
| --- | --- |
| Export format and request value | [`CatalogExportFormat.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportFormat.java.md) |
| Exchange schema (the import template columns), row mapping and CSV formula guard | [`CatalogExportRows.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportRows.java.md) |
| Format writer interface | [`CatalogExportSink.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportSink.java.md) |
| CSV writer (BOM, CRLF, guard) | [`CsvExportSink.java.md`](src/main/java/bd/mediwish/catalog/CsvExportSink.java.md) |
| XLSX writer (inline string cells) | [`XlsxExportSink.java.md`](src/main/java/bd/mediwish/catalog/XlsxExportSink.java.md) |
| Batched snapshot export to a temporary file | [`CatalogExportService.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportService.java.md) |
| `GET /api/staff/products/export` HTTP adapter | [`CatalogExportController.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportController.java.md) |
| Shared literal search pattern (changed) | [`ProductService.java.md`](src/main/java/bd/mediwish/catalog/ProductService.java.md) |
| CORS exposed `Content-Disposition` (changed) | [`SecurityConfiguration.java.md`](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) |
| Format units | [`CatalogExportFormatTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportFormatTest.java.md) |
| Schema and guard units U-R1-U-R5 | [`CatalogExportRowsTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportRowsTest.java.md) |
| CSV units U-C1-U-C5 | [`CsvExportSinkTest.java.md`](src/test/java/bd/mediwish/catalog/CsvExportSinkTest.java.md) |
| XLSX units U-X1-U-X3 | [`XlsxExportSinkTest.java.md`](src/test/java/bd/mediwish/catalog/XlsxExportSinkTest.java.md) |
| Service units U-S1-U-S3, including temp-file cleanup on failure | [`CatalogExportServiceTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportServiceTest.java.md) |
| Controller units U-H1-U-H6 | [`CatalogExportControllerTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportControllerTest.java.md) |
| Search pattern unit (changed) | [`ProductServiceTest.java.md`](src/test/java/bd/mediwish/catalog/ProductServiceTest.java.md) |
| Export route in the production chain matrix (changed) | [`CatalogSecurityTest.java.md`](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md) |
| CORS exposed header assertions (changed) | [`SecurityConfigurationTest.java.md`](src/test/java/bd/mediwish/web/SecurityConfigurationTest.java.md) |
| CORS filter exposed header assertion (changed) | [`BoundedCorsFilterTest.java.md`](src/test/java/bd/mediwish/web/BoundedCorsFilterTest.java.md) |
| FastCSV and fastexcel; fastexcel-reader is a compile dependency since Ticket 21 (changed) | [`pom.xml.md`](pom.xml.md) |
| Byte `download` helper asserting `no-store` and request ID (changed) | [`CatalogTestApi.java.md`](src/test/java/bd/mediwish/catalog/CatalogTestApi.java.md) |
| Integration and contract IT-1-IT-9 (IT-1, IT-8 sanity) | [`CatalogExportIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportIT.java.md) |
| Regression and security R-1-R-4, R-6-R-8 | [`CatalogExportRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportRegressionIT.java.md) |
| Statement counts, 5,000-row timing and production socket timeout Q-1-Q-3 | [`CatalogExportQueriesIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportQueriesIT.java.md) |
| Export then re-import (Tickets 21 + 22): CSV and XLSX, Admin and Moderator, every row UNCHANGED; formula-like text still refused | [`CatalogExchangeRoundTripIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExchangeRoundTripIT.java.md) |

Verification on 2026-11-30, working changes over `00accb4`: with the ticket `pom.xml` and no dependency pins, `.\mvnw.cmd -o test` passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips), and `-o dependency:tree` shows `fastcsv` 4.4.1 and `fastexcel` 0.20.3 (with `opczip` 1.2.0) at compile scope and `fastexcel-reader` 0.20.3 (with `aalto-xml` 1.4.0) at test scope.

Backend T5-T7 integration, 2026-11-30 on the same working changes, UTF-8 cluster 55433 with a throwaway role: `.\mvnw.cmd -o verify "-Dit.test=CatalogExportIT,CatalogExportRegressionIT,CatalogExportQueriesIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"` passed 18 integration tests (9 + 7 + 2); after review changes it passed 18 again with `"-Dspring-boot.repackage.skip=true"`. Q-1 measured 5 and 23 statements (difference 18, at the bound); Q-2 recorded 5,000 Products as CSV in 136 ms (724,042 bytes) and XLSX in 333 ms (484,823 bytes). R-7 saw 3 overlapping exports in each of three runs. The live frontend probe is recorded on its own page; cumulative suites and browser tasks remain open.

## Ticket 22.01: derived prices in the catalog export

The export adds five derived columns after the 15 stored ones (`derived.effectivePrice`, `derived.discountTargetType`, `derived.discountKind`, `derived.discountValue`, `derived.discountSaving`): today's price and applied Discount exactly as the staff Products list shows them, priced per 500-row batch on one Dhaka business date that also names the file. The import accepts these columns but never reads them into a price, field or Discount; it reports `derivedCellsIgnored`, the rows whose derived cells differ from today's values, and stores it on `catalog_imports` (changeset `022-catalog-import-derived-cells`) so a replay returns it.

| Boundary | Documentation |
| --- | --- |
| 20-column schema and derived cells (changed) | [`CatalogExportRows.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportRows.java.md) |
| Per-batch pricing, one business date, `CatalogExport` result (changed) | [`CatalogExportService.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportService.java.md) |
| File name from the service (changed) | [`CatalogExportController.java.md`](src/main/java/bd/mediwish/catalog/CatalogExportController.java.md) |
| Shared `AppliedDiscount` value formatting (changed) | [`DiscountViews.java.md`](src/main/java/bd/mediwish/catalog/DiscountViews.java.md), [`ProductService.java.md`](src/main/java/bd/mediwish/catalog/ProductService.java.md) |
| Derived header mapping and `derivedChanged` (changed) | [`CatalogImportRules.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportRules.java.md) |
| `derivedCellsIgnored` evaluation, storage and replay (changed) | [`CatalogImportService.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportService.java.md), [`CatalogImportReport.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportReport.java.md), [`CatalogImport.java.md`](src/main/java/bd/mediwish/catalog/CatalogImport.java.md), [`CatalogImportRepository.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportRepository.java.md), [`CatalogImportController.java.md`](src/main/java/bd/mediwish/catalog/CatalogImportController.java.md) |
| 20-column bound note (changed) | [`XlsxSheetReader.java.md`](src/main/java/bd/mediwish/catalog/XlsxSheetReader.java.md) |
| Changeset `022-catalog-import-derived-cells` (changed) | [`db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md), [`db-architecture.md`](db-architecture.md), [`code-architecture.md`](code-architecture.md) |
| Export derived-column integration IT-D1-IT-D6 (IT-D1 sanity) | [`CatalogExportDerivedIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportDerivedIT.java.md) |
| Import of derived columns IT-I1-IT-I4 (IT-I1 sanity) | [`CatalogImportDerivedIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportDerivedIT.java.md) |
| Export unit and integration tests (changed): U-D8-U-D10, R-D1-R-D6, Q-1-Q-3 on priced data | [`CatalogExportRowsTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportRowsTest.java.md), [`CatalogExportServiceTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportServiceTest.java.md), [`CatalogExportControllerTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportControllerTest.java.md), [`CatalogExportIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportIT.java.md), [`CatalogExportRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportRegressionIT.java.md), [`CatalogExportQueriesIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogExportQueriesIT.java.md) |
| Import unit and integration tests (changed): U-I1-U-I11, V4, IT-M1, Q-4 | [`CatalogImportRulesTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportRulesTest.java.md), [`CatalogImportServiceTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportServiceTest.java.md), [`CatalogImportControllerTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportControllerTest.java.md), [`CsvSheetReaderTest.java.md`](src/test/java/bd/mediwish/catalog/CsvSheetReaderTest.java.md), [`XlsxSheetReaderTest.java.md`](src/test/java/bd/mediwish/catalog/XlsxSheetReaderTest.java.md), [`CatalogImportMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportMigrationIT.java.md), [`CatalogImportQueriesIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogImportQueriesIT.java.md), [`StaffCatalogImportIT.java.md`](src/test/java/bd/mediwish/catalog/StaffCatalogImportIT.java.md) |

## Ticket 20 catalog cache freshness

The storefront caches the four public catalog reads keyed by the committed catalog version (`cv={generation}.{version}.{businessDate}`); the backend adds the `catalog_version` row, `GET /api/catalog/version` and a bump in every catalog command's own transaction (tasks T2 and T4). The [changelog](src/main/resources/db/changelog/db.changelog-master.yaml.md), [database architecture](db-architecture.md) and [code architecture](code-architecture.md) pages record the table, lock duration, data-changeset bump rule and invariants. Acceptance coverage and how to run it: [ticket-20-e2e.md](ticket-20-e2e.md).

| Boundary | Documentation |
| --- | --- |
| Catalog version counter (`markChanged`, `current`) | [`CatalogVersion.java.md`](src/main/java/bd/mediwish/catalog/CatalogVersion.java.md) |
| `GET /api/catalog/version` | [`CatalogVersionController.java.md`](src/main/java/bd/mediwish/catalog/CatalogVersionController.java.md) |
| `CatalogVersionView` (changed) | [`PublicCatalogViews.java.md`](src/main/java/bd/mediwish/catalog/PublicCatalogViews.java.md) |
| Product create, catalog and pricing bumps, import variants included (changed) | [`ProductService.java.md`](src/main/java/bd/mediwish/catalog/ProductService.java.md) |
| Category create and update bumps (changed) | [`CategoryService.java.md`](src/main/java/bd/mediwish/catalog/CategoryService.java.md) |
| Discount create, update and end bumps (changed) | [`DiscountService.java.md`](src/main/java/bd/mediwish/catalog/DiscountService.java.md) |
| Image upload, alt text, reorder and remove bumps (changed) | [`ProductImageService.java.md`](src/main/java/bd/mediwish/catalog/ProductImageService.java.md) |
| `PUBLIC_CATALOG_VERSION` matcher (changed) | [`SecurityConfiguration.java.md`](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) |
| Changeset `022-catalog-version` (changed) | [`db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md) |
| Counter units | [`CatalogVersionTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogVersionTest.java.md) |
| Version route units | [`CatalogVersionControllerTest.java.md`](src/test/java/bd/mediwish/catalog/CatalogVersionControllerTest.java.md) |
| Product fan-out units (changed) | [`ProductServiceTest.java.md`](src/test/java/bd/mediwish/catalog/ProductServiceTest.java.md) |
| Category fan-out units (changed) | [`CategoryServiceTest.java.md`](src/test/java/bd/mediwish/catalog/CategoryServiceTest.java.md) |
| Discount fan-out units (changed) | [`DiscountServiceTest.java.md`](src/test/java/bd/mediwish/catalog/DiscountServiceTest.java.md) |
| Image fan-out units (changed) | [`ProductImageServiceTest.java.md`](src/test/java/bd/mediwish/catalog/ProductImageServiceTest.java.md) |
| Version route in the security chain (changed) | [`CatalogSecurityTest.java.md`](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md) |
| Migration | [`CatalogVersionMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogVersionMigrationIT.java.md) |
| Bump per command, restart safety and contract | [`CatalogVersionIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogVersionIT.java.md) |
| Failed bump rolls back an edit, image upload or import | [`CatalogVersionFailureIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogVersionFailureIT.java.md) |
| Dhaka midnight | [`CatalogVersionMidnightIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogVersionMidnightIT.java.md) |
| Concurrency (V-8), commit-time bump while an import waits | [`ConcurrentCatalogVersionIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentCatalogVersionIT.java.md) |
| Statement counts | [`CatalogQueryCountIT.java.md`](src/test/java/bd/mediwish/catalog/CatalogQueryCountIT.java.md) |
| Counter excluded from unrelated-table fingerprints, +3 asserted (changed) | [`DiscountRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/DiscountRegressionIT.java.md) |
| `raceUnderLock` and `awaitBlocked` shared (changed) | [`ConcurrentCatalogIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentCatalogIT.java.md) |

## Ticket 23: guest cart quote

The stateless `POST /api/cart/quote` (implementation plan T2/T4) and its tests. The three integration classes (T5-T7) read the raw JSON over real HTTP and PostgreSQL, so they compiled and ran red before any production cart class existed. Coverage, tags and how to run them: [ticket-23-e2e.md](ticket-23-e2e.md).

| Area | Mirror |
| --- | --- |
| Contract and security IT-1-IT-10, T7 sanity smoke and 50-line payload bound | [`PublicCartQuoteIT.java.md`](src/test/java/bd/mediwish/catalog/PublicCartQuoteIT.java.md) |
| Regression, security and recovery R-1-R-3, S-1, S-2, Rec-1, Rec-2 | [`PublicCartRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/PublicCartRegressionIT.java.md) |
| One snapshot across an atomic price and Discount commit C-1 | [`ConcurrentCartQuoteIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentCartQuoteIT.java.md) |
| Connection-loss proxy made public for Rec-2 (changed) | [`DisconnectableTcpProxy.java.md`](src/test/java/bd/mediwish/health/DisconnectableTcpProxy.java.md) |
| Strict quote body parser (T2) | [`PublicCartRequests.java.md`](src/main/java/bd/mediwish/catalog/PublicCartRequests.java.md) |
| Stateless quote service: one snapshot, `CurrentPrices`, batched images (T2) | [`PublicCartService.java.md`](src/main/java/bd/mediwish/catalog/PublicCartService.java.md) |
| Quote records, explicit-null UNAVAILABLE line and exact money (T2) | [`PublicCartViews.java.md`](src/main/java/bd/mediwish/catalog/PublicCartViews.java.md) |
| `POST /api/cart/quote` route (T4) | [`PublicCartController.java.md`](src/main/java/bd/mediwish/catalog/PublicCartController.java.md) |
| Parser unit tests U-B1-U-B10 | [`PublicCartRequestsTest.java.md`](src/test/java/bd/mediwish/catalog/PublicCartRequestsTest.java.md) |
| View unit tests U-B11-U-B15 (and U-B22 views half) | [`PublicCartViewsTest.java.md`](src/test/java/bd/mediwish/catalog/PublicCartViewsTest.java.md) |
| Service Mockito tests U-B16-U-B22 | [`PublicCartServiceTest.java.md`](src/test/java/bd/mediwish/catalog/PublicCartServiceTest.java.md) |
| Controller MockMvc contract tests (T4) | [`PublicCartControllerTest.java.md`](src/test/java/bd/mediwish/catalog/PublicCartControllerTest.java.md) |

Written test-first on 2026-12-04 over `70521c5`. Red run the same day before any production cart class: 20 tests, 20 failures, each on its first quote status (`403 ACCESS_DENIED` from the CSRF filter until T4 exempts the route; a `GET` answers `401 AUTHENTICATION_REQUIRED`).

Changed for Ticket 23 T2/T4 (sections appended to the existing mirrors): [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`PUBLIC_CART_QUOTE`: CSRF ignore list, public body limit, `permitAll` for `POST` only), [CatalogSecurityTest](src/test/java/bd/mediwish/web/CatalogSecurityTest.java.md), [ProductRepository](src/main/java/bd/mediwish/catalog/ProductRepository.java.md) (Javadoc: the cart quote is a second reader of `findWithCategoryByIdIn`), [AuthRequestBodyLimitFilter](src/main/java/bd/mediwish/web/AuthRequestBodyLimitFilter.java.md), [CurrentPrices](src/main/java/bd/mediwish/catalog/CurrentPrices.java.md), [EffectivePrice](src/main/java/bd/mediwish/catalog/EffectivePrice.java.md), [ConcurrentDiscountIT](src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java.md) (its `PausedPrices` pause point is shared with `ConcurrentCartQuoteIT`) and [code-architecture](code-architecture.md#ticket-23-guest-cart-quote) (boundary and the deliberate `catalog` packaging exception, plan E5). No schema change, no new error code, no log statement.

T2/T4 unit verification on 2026-12-04, working changes over `70521c5`: red first (`.\mvnw.cmd -o test "-Dtest=PublicCart*Test"` with throwing skeletons: 25 tests, 8 failures, 17 errors; then `PublicCartControllerTest,CatalogSecurityTest` before wiring: the anonymous quote got `403`), then `.\mvnw.cmd -o test` passed all 1,287 unit tests (0 failures, errors or skips; 28 cart unit tests plus 2 new `CatalogSecurityTest` cases). The same day `.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,PublicCartRegressionIT,ConcurrentCartQuoteIT"` passed 20 of 20 integration tests.

## Ticket 24: account cart

The signed-in User's server cart and the guest-cart merge on sign-in (implementation plan T2, T4, the backend half of T5, and the backend half of T6), in the new `cart` feature package with changeset `023-account-cart`. Boundary: [code-architecture](code-architecture.md#ticket-24-account-cart); tables: [db-architecture](db-architecture.md#ticket-24-account-cart).

| Area | Mirror |
| --- | --- |
| Pure merge rules: unlisted, 99 cap, 50-line limit (T2) | [`CartMerge.java.md`](src/main/java/bd/mediwish/cart/CartMerge.java.md) |
| `cart_lines` entity and key | [`CartLine.java.md`](src/main/java/bd/mediwish/cart/CartLine.java.md), [`CartLineId.java.md`](src/main/java/bd/mediwish/cart/CartLineId.java.md) |
| Line and merge-record queries | [`CartLineRepository.java.md`](src/main/java/bd/mediwish/cart/CartLineRepository.java.md) |
| `409 CART_FULL` signal | [`CartFullException.java.md`](src/main/java/bd/mediwish/cart/CartFullException.java.md) |
| Strict path id, quantity and merge body parser | [`AccountCartRequests.java.md`](src/main/java/bd/mediwish/cart/AccountCartRequests.java.md) |
| Response, seen prices and stored merge outcome | [`AccountCartViews.java.md`](src/main/java/bd/mediwish/cart/AccountCartViews.java.md) |
| User-locked writes and repeatable-read read | [`AccountCartService.java.md`](src/main/java/bd/mediwish/cart/AccountCartService.java.md) |
| Five `/api/user/me/cart` routes (T4) | [`AccountCartController.java.md`](src/main/java/bd/mediwish/cart/AccountCartController.java.md) |
| Public quote record moved out of `PublicCartViews` (E14) | [`PublicCartQuote.java.md`](src/main/java/bd/mediwish/catalog/PublicCartQuote.java.md) |
| Merge unit tests U-B1-U-B12 | [`CartMergeTest.java.md`](src/test/java/bd/mediwish/cart/CartMergeTest.java.md) |
| Parser unit tests U-B13, U-B14 | [`AccountCartRequestsTest.java.md`](src/test/java/bd/mediwish/cart/AccountCartRequestsTest.java.md) |
| Service Mockito tests U-B15-U-B24 | [`AccountCartServiceTest.java.md`](src/test/java/bd/mediwish/cart/AccountCartServiceTest.java.md) |
| View tests U-B25 | [`AccountCartViewsTest.java.md`](src/test/java/bd/mediwish/cart/AccountCartViewsTest.java.md) |
| Controller MockMvc tests U-B26, U-B27 | [`AccountCartControllerTest.java.md`](src/test/java/bd/mediwish/cart/AccountCartControllerTest.java.md) |
| Route security and deny-by-default probes | [`AccountCartSecurityTest.java.md`](src/test/java/bd/mediwish/web/AccountCartSecurityTest.java.md) |
| Changeset M-1-M-4 | [`AccountCartMigrationIT.java.md`](src/test/java/bd/mediwish/cart/AccountCartMigrationIT.java.md) |
| HTTP and PostgreSQL contract IT-1-IT-11 and the T7 sanity method | [`AccountCartIT.java.md`](src/test/java/bd/mediwish/catalog/AccountCartIT.java.md), helper [`AccountCartApi.java.md`](src/test/java/bd/mediwish/catalog/AccountCartApi.java.md) |
| T7 statement counts (V4), worst-case response size and latency record | [`AccountCartPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/AccountCartPerformanceIT.java.md) |
| Concurrency C-1-C-3 (IT-12, V3) and recovery Rec-1 | [`ConcurrentAccountCartIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentAccountCartIT.java.md) |
| Regression R-1, security S-1-S-4, recovery Rec-2 (restart) and Rec-3 (database outage) | [`AccountCartRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/AccountCartRegressionIT.java.md) |
| Shared quote fixtures for unit tests | [`PublicCartQuoteFixtures.java.md`](src/test/java/bd/mediwish/catalog/PublicCartQuoteFixtures.java.md) |

Changed for Ticket 24 (sections appended to the existing mirrors): [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (cart routes, four roles, Bearer command CSRF exemption, 16 KiB body limit, observed deny codes), [AuthRequestBodyLimitFilter](src/main/java/bd/mediwish/web/AuthRequestBodyLimitFilter.java.md), [ApiError](src/main/java/bd/mediwish/web/ApiError.java.md) and [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) (`CART_FULL`, 409), [messages.properties](src/main/resources/messages.properties.md), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`023-account-cart`), [CatalogRequests](src/main/java/bd/mediwish/catalog/CatalogRequests.java.md), [PublicCartRequests](src/main/java/bd/mediwish/catalog/PublicCartRequests.java.md), [PublicCartViews](src/main/java/bd/mediwish/catalog/PublicCartViews.java.md) and [PublicCartService](src/main/java/bd/mediwish/catalog/PublicCartService.java.md) (E14 public API, guest behaviour unchanged), [PublicCartRequestsTest](src/test/java/bd/mediwish/catalog/PublicCartRequestsTest.java.md), [PublicCartRegressionIT](src/test/java/bd/mediwish/catalog/PublicCartRegressionIT.java.md) (R-2 now counts `cart_lines` and `cart_merges` rows) and [CatalogVersionMigrationIT](src/test/java/bd/mediwish/catalog/CatalogVersionMigrationIT.java.md) (note only; the test is unchanged) and [UserProfileIT](src/test/java/bd/mediwish/auth/UserProfileIT.java.md) (the `/api/user/me` route inventory now includes the five cart routes). No new log statement.

Red evidence on 2026-12-05 over `8f725e8` (working changes): `CartMergeTest` against a stub, 12 tests, 10 failures; the other `AccountCart*Test` classes failed to compile before their production classes existed. The controller, views and security tests were written after the wiring. Mutation spot-checks (removing the 50-line cap, the listed check or the stored-outcome replay) each turned service, views or merge tests red, and the code was restored.

Green on 2026-12-05: `.\mvnw.cmd -o -q test "-Dtest=AccountCartSecurityTest,CatalogSecurityTest,AccountCart*Test,ApiError*Test,*Message*Test"` passed 87 tests. `.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=AccountCartIT,AccountCartMigrationIT,CatalogVersionMigrationIT,PublicCartRegressionIT"` passed 23 of 24; the IT-11 statement bound was then corrected (7 statements, including 3 from the Bearer filter, the same for 1 and 50 lines). `-Dit.test=AccountCartIT,ConcurrentAccountCartIT` then passed 13 of 13. The first full `.\mvnw.cmd -o verify` failed only `UserProfileIT`'s `/api/user/me` route inventory, which now lists the cart routes. The rerun passed: 1,378 unit tests, and 520 integration tests with 0 failures and 1 skip (the existing `DependencyCompatibilityIT`).

## Ticket 07 support-assisted account recovery

Admin `GET`/`POST /api/admin/users/{userId}/account-recovery` and public `POST /api/auth/account-recovery/complete` (implementation plan T2/T4), schema changeset `024-account-recovery`. Coverage, tags and how to run: [ticket-07-e2e.md](ticket-07-e2e.md); boundary and lock order: [code-architecture](code-architecture.md#ticket-07-support-assisted-account-recovery), [db-architecture](db-architecture.md#ticket-07-account-recovery).

| Project file | Documentation |
| --- | --- |
| `src/main/java/bd/mediwish/admin/AdminAccountRecoveryController.java` | [src/main/java/bd/mediwish/admin/AdminAccountRecoveryController.java](src/main/java/bd/mediwish/admin/AdminAccountRecoveryController.java.md) |
| `src/main/java/bd/mediwish/auth/AccountRecoveryCheck.java` | [src/main/java/bd/mediwish/auth/AccountRecoveryCheck.java](src/main/java/bd/mediwish/auth/AccountRecoveryCheck.java.md) |
| `src/main/java/bd/mediwish/auth/AccountRecoveryCheckRepository.java` | [src/main/java/bd/mediwish/auth/AccountRecoveryCheckRepository.java](src/main/java/bd/mediwish/auth/AccountRecoveryCheckRepository.java.md) |
| `src/main/java/bd/mediwish/auth/AccountRecoveryController.java` | [src/main/java/bd/mediwish/auth/AccountRecoveryController.java](src/main/java/bd/mediwish/auth/AccountRecoveryController.java.md) |
| `src/main/java/bd/mediwish/auth/AccountRecoveryRefusedException.java` | [src/main/java/bd/mediwish/auth/AccountRecoveryRefusedException.java](src/main/java/bd/mediwish/auth/AccountRecoveryRefusedException.java.md) |
| `src/main/java/bd/mediwish/auth/AccountRecoveryRules.java` | [src/main/java/bd/mediwish/auth/AccountRecoveryRules.java](src/main/java/bd/mediwish/auth/AccountRecoveryRules.java.md) |
| `src/main/java/bd/mediwish/auth/AccountRecoveryService.java` | [src/main/java/bd/mediwish/auth/AccountRecoveryService.java](src/main/java/bd/mediwish/auth/AccountRecoveryService.java.md) |
| `src/main/java/bd/mediwish/auth/RecoveryCodeInvalidException.java` | [src/main/java/bd/mediwish/auth/RecoveryCodeInvalidException.java](src/main/java/bd/mediwish/auth/RecoveryCodeInvalidException.java.md) |
| `src/main/java/bd/mediwish/auth/RecoveryCommandConflictException.java` | [src/main/java/bd/mediwish/auth/RecoveryCommandConflictException.java](src/main/java/bd/mediwish/auth/RecoveryCommandConflictException.java.md) |
| `src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java` | [src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java](src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java](src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java](src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java](src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java](src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java.md) |
| `src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java` | [src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java](src/test/java/bd/mediwish/web/AccountRecoverySecurityTest.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryIT.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryIT.java](src/test/java/bd/mediwish/auth/AccountRecoveryIT.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryPerformanceIT.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryPerformanceIT.java](src/test/java/bd/mediwish/auth/AccountRecoveryPerformanceIT.java.md) |
| `src/test/java/bd/mediwish/auth/AccountRecoveryRegressionIT.java` | [src/test/java/bd/mediwish/auth/AccountRecoveryRegressionIT.java](src/test/java/bd/mediwish/auth/AccountRecoveryRegressionIT.java.md) |
| `src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java` | [src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java](src/test/java/bd/mediwish/auth/ConcurrentAccountRecoveryIT.java.md) |

Changed for Ticket 07 (existing mirrors): [RevocationReason](src/main/java/bd/mediwish/auth/RevocationReason.java.md) (`account-recovery`), [SecurityAuditEvent](src/main/java/bd/mediwish/auth/SecurityAuditEvent.java.md) (two recovery events), [CurrentPasswordConfirmation](src/main/java/bd/mediwish/auth/CurrentPasswordConfirmation.java.md) (shared counter), [User](src/main/java/bd/mediwish/user/User.java.md) (`replacePasswordHash`), [UserRepository](src/main/java/bd/mediwish/user/UserRepository.java.md) (`findByUsernameForUpdate`), [ApiError](src/main/java/bd/mediwish/web/ApiError.java.md), [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [messages.properties](src/main/resources/messages.properties.md), [SessionService](src/main/java/bd/mediwish/auth/SessionService.java.md) (recovery revokes all sessions), [AuthRequestBodyLimitFilter](src/main/java/bd/mediwish/web/AuthRequestBodyLimitFilter.java.md) (Admin recovery command), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) and [AuthApi](src/test/java/bd/mediwish/auth/AuthApi.java.md) (recovery helpers).

## Ticket 25: COD checkout

One durable COD Order per placement from guest or account checkout (implementation plan T2 and T4, backend halves of T5–T7), in the new `order` feature package with changeset `025-orders`. Boundary, steps and lock order: [code-architecture](code-architecture.md#ticket-25-cod-checkout); tables: [db-architecture](db-architecture.md#ticket-25-orders).

| Area | Mirror |
| --- | --- |
| Generic line reference (E10) | [`CatalogItemType.java.md`](src/main/java/bd/mediwish/order/CatalogItemType.java.md), [`CatalogItemRef.java.md`](src/main/java/bd/mediwish/order/CatalogItemRef.java.md) |
| Strict body parser and parsed request | [`CheckoutRequests.java.md`](src/main/java/bd/mediwish/order/CheckoutRequests.java.md), [`CheckoutRequest.java.md`](src/main/java/bd/mediwish/order/CheckoutRequest.java.md) |
| Request fingerprint (E4) | [`PlacementFingerprint.java.md`](src/main/java/bd/mediwish/order/PlacementFingerprint.java.md) |
| Pricing snapshot and totals | [`CheckoutPricing.java.md`](src/main/java/bd/mediwish/order/CheckoutPricing.java.md) |
| Tracking Number and guest password | [`TrackingNumbers.java.md`](src/main/java/bd/mediwish/order/TrackingNumbers.java.md), [`GuestPasswords.java.md`](src/main/java/bd/mediwish/order/GuestPasswords.java.md) |
| Placement answer | [`PlacementOutcome.java.md`](src/main/java/bd/mediwish/order/PlacementOutcome.java.md) |
| Delivery Fee seam (E11) | [`DeliveryFee.java.md`](src/main/java/bd/mediwish/order/DeliveryFee.java.md) |
| Guest binding cookie (E2) | [`GuestCheckoutCookie.java.md`](src/main/java/bd/mediwish/order/GuestCheckoutCookie.java.md) |
| Refusal signals | [`CheckoutChangedException.java.md`](src/main/java/bd/mediwish/order/CheckoutChangedException.java.md), [`PlacementConflictException.java.md`](src/main/java/bd/mediwish/order/PlacementConflictException.java.md), [`GuestCheckoutBindingException.java.md`](src/main/java/bd/mediwish/order/GuestCheckoutBindingException.java.md) |
| Native SQL over the three tables | [`OrderRepository.java.md`](src/main/java/bd/mediwish/order/OrderRepository.java.md) |
| Five placement steps | [`CheckoutService.java.md`](src/main/java/bd/mediwish/order/CheckoutService.java.md) |
| Four routes | [`CheckoutController.java.md`](src/main/java/bd/mediwish/order/CheckoutController.java.md) |
| Account cart seam (E16) | [`CheckoutCart.java.md`](src/main/java/bd/mediwish/cart/CheckoutCart.java.md) |
| Unit tests U-B1–U-B4, U-B5, U-B6–U-B9 | [`CheckoutRequestsTest.java.md`](src/test/java/bd/mediwish/order/CheckoutRequestsTest.java.md), [`PlacementFingerprintTest.java.md`](src/test/java/bd/mediwish/order/PlacementFingerprintTest.java.md), [`CheckoutPricingTest.java.md`](src/test/java/bd/mediwish/order/CheckoutPricingTest.java.md) |
| Unit tests U-B10–U-B12 | [`TrackingNumbersTest.java.md`](src/test/java/bd/mediwish/order/TrackingNumbersTest.java.md), [`GuestPasswordsTest.java.md`](src/test/java/bd/mediwish/order/GuestPasswordsTest.java.md), [`PlacementOutcomeTest.java.md`](src/test/java/bd/mediwish/order/PlacementOutcomeTest.java.md) |
| Service tests U-B13–U-B17 | [`CheckoutServiceTest.java.md`](src/test/java/bd/mediwish/order/CheckoutServiceTest.java.md) |
| Unit tests U-B18, U-B19 | [`DeliveryFeeTest.java.md`](src/test/java/bd/mediwish/order/DeliveryFeeTest.java.md), [`GuestCheckoutCookieTest.java.md`](src/test/java/bd/mediwish/order/GuestCheckoutCookieTest.java.md) |
| Controller tests U-B20, U-B21; route security U-B22 | [`CheckoutControllerTest.java.md`](src/test/java/bd/mediwish/order/CheckoutControllerTest.java.md), [`CheckoutSecurityTest.java.md`](src/test/java/bd/mediwish/web/CheckoutSecurityTest.java.md) |
| Shared IT helper | [`CheckoutApi.java.md`](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md) |
| IT-1, IT-2, IT-3 | [`CheckoutIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutIT.java.md), [`ConcurrentCheckoutIT.java.md`](src/test/java/bd/mediwish/catalog/ConcurrentCheckoutIT.java.md), [`CheckoutRecoveryIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutRecoveryIT.java.md) |
| IT-4, IT-5, IT-6 | [`CheckoutConflictIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutConflictIT.java.md), [`CheckoutFreshnessIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutFreshnessIT.java.md), [`CheckoutClosureIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutClosureIT.java.md) |
| IT-7, IT-8, IT-9 | [`CheckoutAddressIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutAddressIT.java.md), [`CheckoutSecurityIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutSecurityIT.java.md), [`OrderMigrationIT.java.md`](src/test/java/bd/mediwish/order/OrderMigrationIT.java.md) |
| R-1, P-1 | [`CheckoutRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutRegressionIT.java.md), [`CheckoutPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/CheckoutPerformanceIT.java.md) |

Changed for Ticket 25 (sections appended to the existing mirrors): [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (three matchers, CSRF on guest commands, 16 KiB limit, four roles), [ApiError](src/main/java/bd/mediwish/web/ApiError.java.md) and [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) (`CHECKOUT_CHANGED`, `PLACEMENT_CONFLICT` with `trackingNumber`, binding `ACCESS_DENIED`), [messages.properties](src/main/resources/messages.properties.md), [application.yaml](src/main/resources/application.yaml.md) and [.env.example](.env.example.md) (`APP_CHECKOUT_DELIVERY_FEE`, no default), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`025-orders`), [CartLineRepository](src/main/java/bd/mediwish/cart/CartLineRepository.java.md) (`deleteByUserId`), [TestDatabase](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md) (fee `17.25`), [TestApplication](src/test/java/bd/mediwish/testsupport/TestApplication.java.md) (`restart(Map)`), [ConfigurationIT](src/test/java/bd/mediwish/health/ConfigurationIT.java.md), [AdminProfileSchemaGuardIT](src/test/java/bd/mediwish/auth/AdminProfileSchemaGuardIT.java.md), [UserProfileIT](src/test/java/bd/mediwish/auth/UserProfileIT.java.md), [AddressBookRegressionIT](src/test/java/bd/mediwish/auth/AddressBookRegressionIT.java.md) and [AccountCartRegressionIT](src/test/java/bd/mediwish/catalog/AccountCartRegressionIT.java.md). No new log statement.

Verification on 2026-12-06, working changes over `2859583`, cluster 55433 with a disposable non-superuser role per run (offline Maven from `backend/`):

- Unit: `.\mvnw.cmd -o test "-Dtest=Checkout*Test,Placement*Test,TrackingNumbers*Test,GuestPasswords*Test,DeliveryFee*Test,GuestCheckoutCookie*Test" "-Dsurefire.failIfNoSpecifiedTests=false"` passed 39 tests.
- `.\mvnw.cmd -o verify "-Dit.test=CheckoutIT,OrderMigrationIT,ConcurrentCheckoutIT,CheckoutRecoveryIT,CheckoutConflictIT,CheckoutFreshnessIT" ...` passed 17 integration tests.
- `.\mvnw.cmd -o verify "-Dtest=SecurityConfigurationTest,ApiError*Test,*Message*Test,ProfileBodyLimitTest,ApiExceptionHandler*Test" "-Dit.test=CheckoutClosureIT,CheckoutAddressIT,CheckoutSecurityIT,CheckoutRegressionIT,CheckoutPerformanceIT,AccountCartRegressionIT,AddressBookRegressionIT,UserProfileIT,UserProfileRegressionIT,ConfigurationIT,AdminProfileSchemaGuardIT,AccountCartMigrationIT,AccountRecoveryMigrationIT,CatalogVersionMigrationIT,SearchMigrationIT,LegacyUserMigrationIT,DependencyCompatibilityIT,FirstAdminProvisioningIT,AccountCartIT,AddressBookIT,PublicCartRegressionIT,DiscountRegressionIT,AdminProfileRegressionIT" ...` passed 133 unit and 104 integration tests (1 existing `DependencyCompatibilityIT` skip). The first attempt failed to compile one `CheckoutSecurityIT` line (fixed).
- P-1 (V6): a guest placement prepares 6 statements and an account placement 14, the same for 1 and 50 lines (23–90 ms, informational).
- Not run: the full `.\mvnw.cmd -o verify` suite and the browser suite (frontend agent).

## Ticket 26: Order notification tests

Backend integration tests and helpers for durable Order notifications in the `bd.mediwish.notification` feature (implementation and E2E plans in the Ticket 26 drafts). They drive `NotificationWorker.runOnce(now)` with explicit instants against controlled providers.

| Area | Mirror |
| --- | --- |
| Controlled providers and their unit test | [`ControlledNotificationProviders.java.md`](src/test/java/bd/mediwish/catalog/ControlledNotificationProviders.java.md), [`ControlledNotificationProvidersTest.java.md`](src/test/java/bd/mediwish/catalog/ControlledNotificationProvidersTest.java.md) |
| Shared IT helper | [`NotificationTestApi.java.md`](src/test/java/bd/mediwish/catalog/NotificationTestApi.java.md) |
| IT-26-01 contract, IT-26-02 recovery | [`OrderNotificationIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationIT.java.md), [`OrderNotificationRecoveryIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationRecoveryIT.java.md) |
| IT-26-03 regression, IT-26-04 outcomes | [`OrderNotificationRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationRegressionIT.java.md), [`OrderNotificationOutcomeIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationOutcomeIT.java.md) |
| IT-26-05 concurrency, IT-26-06 security | [`OrderNotificationConcurrencyIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationConcurrencyIT.java.md), [`OrderNotificationSecurityIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationSecurityIT.java.md) |
| IT-26-07 migration, IT-26-08 performance | [`OrderNotificationMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md), [`OrderNotificationPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/OrderNotificationPerformanceIT.java.md) |

Changed for Ticket 26 (sections appended to the existing mirrors): [TestDatabase](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md) (capture provider, per-instance capture directory, worker off) and [ConfigurationIT](src/test/java/bd/mediwish/health/ConfigurationIT.java.md) (CFG-26-01 provider and lease refusals).

## Ticket 26: Order notifications

Durable delivery of committed Order events (implementation plan T2 and T4) in the new `notification` feature package with changeset `026-notification-deliveries`. Boundary and steps: [code-architecture](code-architecture.md#ticket-26-order-notifications); table: [db-architecture](db-architecture.md#ticket-26-notification-deliveries).

| Area | Mirror |
| --- | --- |
| Provider ports and messages | [`SmsGateway.java.md`](src/main/java/bd/mediwish/notification/SmsGateway.java.md), [`EmailTransport.java.md`](src/main/java/bd/mediwish/notification/EmailTransport.java.md), [`OutgoingSms.java.md`](src/main/java/bd/mediwish/notification/OutgoingSms.java.md), [`OutgoingEmail.java.md`](src/main/java/bd/mediwish/notification/OutgoingEmail.java.md), [`SendResult.java.md`](src/main/java/bd/mediwish/notification/SendResult.java.md) |
| Types, channels, states and outcomes | [`NotificationEventType.java.md`](src/main/java/bd/mediwish/notification/NotificationEventType.java.md), [`NotificationChannel.java.md`](src/main/java/bd/mediwish/notification/NotificationChannel.java.md), [`DeliveryState.java.md`](src/main/java/bd/mediwish/notification/DeliveryState.java.md), [`OutcomeCode.java.md`](src/main/java/bd/mediwish/notification/OutcomeCode.java.md) |
| Channel, retry and key rules | [`ChannelRule.java.md`](src/main/java/bd/mediwish/notification/ChannelRule.java.md), [`DeliveryPolicy.java.md`](src/main/java/bd/mediwish/notification/DeliveryPolicy.java.md), [`DedupeKeys.java.md`](src/main/java/bd/mediwish/notification/DedupeKeys.java.md) |
| Message text | [`OrderMessage.java.md`](src/main/java/bd/mediwish/notification/OrderMessage.java.md), [`OrderMessages.java.md`](src/main/java/bd/mediwish/notification/OrderMessages.java.md) |
| Settings, start check and `capture` adapter | [`NotificationProperties.java.md`](src/main/java/bd/mediwish/notification/NotificationProperties.java.md), [`NotificationConfiguration.java.md`](src/main/java/bd/mediwish/notification/NotificationConfiguration.java.md), [`CaptureNotificationGateway.java.md`](src/main/java/bd/mediwish/notification/CaptureNotificationGateway.java.md) |
| Native SQL, worker, status route | [`NotificationRepository.java.md`](src/main/java/bd/mediwish/notification/NotificationRepository.java.md), [`NotificationWorker.java.md`](src/main/java/bd/mediwish/notification/NotificationWorker.java.md), [`NotificationStatusController.java.md`](src/main/java/bd/mediwish/notification/NotificationStatusController.java.md), [`OrderNotFoundException.java.md`](src/main/java/bd/mediwish/order/OrderNotFoundException.java.md) |
| Unit tests U-N1–U-N7, U-N8–U-N12 | [`DeliveryPolicyTest.java.md`](src/test/java/bd/mediwish/notification/DeliveryPolicyTest.java.md), [`ChannelRuleTest.java.md`](src/test/java/bd/mediwish/notification/ChannelRuleTest.java.md), [`OrderMessagesTest.java.md`](src/test/java/bd/mediwish/notification/OrderMessagesTest.java.md), [`DedupeKeysTest.java.md`](src/test/java/bd/mediwish/notification/DedupeKeysTest.java.md) |
| Unit tests U-N13, U-N14 | [`CaptureNotificationGatewayTest.java.md`](src/test/java/bd/mediwish/notification/CaptureNotificationGatewayTest.java.md), [`NotificationConfigurationTest.java.md`](src/test/java/bd/mediwish/notification/NotificationConfigurationTest.java.md) |
| Worker tests U-N15–U-N18 | [`NotificationWorkerTest.java.md`](src/test/java/bd/mediwish/notification/NotificationWorkerTest.java.md) |
| Route tests U-N19, U-N20; security U-N21 | [`NotificationStatusControllerTest.java.md`](src/test/java/bd/mediwish/notification/NotificationStatusControllerTest.java.md), [`NotificationStatusSecurityTest.java.md`](src/test/java/bd/mediwish/web/NotificationStatusSecurityTest.java.md) |

Changed for Ticket 26 (sections appended to the existing mirrors): [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`STAFF_ORDER_NOTIFICATION_STATUS`), [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) (`OrderNotFoundException` to `404 NOT_FOUND`), [application.yaml](src/main/resources/application.yaml.md) and [.env.example](.env.example.md) (`app.notifications`), [messages.properties](src/main/resources/messages.properties.md) (three message keys), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`026-notification-deliveries`). One new log line: `notification.worker.failed step=<step> error=<exception class>`.

Verification on 2026-12-07, base `ed1deb7` plus the uncommitted Ticket 26 changes (offline Maven from `backend/`, test cluster on port 55433 with a throwaway `TEST_DB_*` role, dropped afterwards): `.\mvnw.cmd -o verify "-Dit.test=*Notification*IT,ConfigurationIT,CheckoutIT,CheckoutPerformanceIT,OrderMigrationIT" "-Dtest=notification.*Test"` passed 48 unit and 62 integration tests, 0 failed. After review round 1: `.\mvnw.cmd -o verify "-Dit.test=*Notification*IT,ConfigurationIT,CheckoutIT,CheckoutPerformanceIT,OrderMigrationIT" "-Dtest=notification.*Test,*Notification*Test,web.*Test,order.*Test" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dfailsafe.failIfNoSpecifiedTests=false"` passed 298 unit tests (53 in `notification`) and 64 integration tests, 0 failed, 0 skipped; `BUILD SUCCESS`. After review round 2 (late Rejected/Unavailable fence and `updated_at` checks in IT-26-05f, positive `poll-interval`/`max-attempts`, `Instant` status times), the same command passed 300 unit tests (54 in `notification`) and 66 integration tests, 0 failed, 0 skipped; `BUILD SUCCESS`. After review round 3 (`HOLD_BOUND` raised to a 60 s safety net; the late held pass in IT-26-05f must complete normally), the same command again passed 300 unit and 66 integration tests, 0 failed, 0 skipped; `BUILD SUCCESS`. Not run here: the full `verify` suite.

After the merge into `dev` (`91f4653`, run 2026-12-08 in the Ticket 26 worktree at the identical tree `239f428`, cluster 55433, throwaway role dropped afterwards), as partial cumulative results before the post-merge check was narrowed to the sanity set: `.\mvnw.cmd -o verify` passed 1,538 unit tests and 662 ITs, 0 failures, 1 skipped (`DependencyCompatibilityIT`), `BUILD SUCCESS` in 24:26; `.\mvnw.cmd -o -Pcompatibility verify` passed 1,538 unit tests and 662 ITs, 0 failures, 0 skipped, `BUILD SUCCESS` in 25:38. The post-merge sanity run and the frontend results are in the [frontend Ticket 26 report](../../frontend/docs/ticket-26-e2e.md#verification).

## Ticket 33: Order history

The signed-in User's own Order history and Order details (implementation plan T1, T2 and T4 backend, IT-1, IT-3, P-1), read-only classes in `bd.mediwish.order` beside placement; no schema change. Boundary: [code-architecture](code-architecture.md#ticket-33-order-history); reads and index: [db-architecture](db-architecture.md#ticket-33-order-history-reads).

| Area | Mirror |
| --- | --- |
| Two read routes | [`OrderHistoryController.java.md`](src/main/java/bd/mediwish/order/OrderHistoryController.java.md) |
| `page` and Order id parsing | [`OrderHistoryRequests.java.md`](src/main/java/bd/mediwish/order/OrderHistoryRequests.java.md) |
| Owner-scoped reads | [`OrderHistoryService.java.md`](src/main/java/bd/mediwish/order/OrderHistoryService.java.md), [`OrderHistoryRepository.java.md`](src/main/java/bd/mediwish/order/OrderHistoryRepository.java.md) |
| Customer projection | [`OrderHistoryViews.java.md`](src/main/java/bd/mediwish/order/OrderHistoryViews.java.md) |
| Not-found signal | [`OrderNotFoundException.java.md`](src/main/java/bd/mediwish/order/OrderNotFoundException.java.md) |
| Unit tests U-B1–U-B4 | [`OrderHistoryRequestsTest.java.md`](src/test/java/bd/mediwish/order/OrderHistoryRequestsTest.java.md), [`OrderHistoryServiceTest.java.md`](src/test/java/bd/mediwish/order/OrderHistoryServiceTest.java.md), [`OrderHistoryViewsTest.java.md`](src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java.md) |
| Route security U-B5; controller U-B6 | [`OrderHistorySecurityTest.java.md`](src/test/java/bd/mediwish/web/OrderHistorySecurityTest.java.md), [`OrderHistoryControllerTest.java.md`](src/test/java/bd/mediwish/order/OrderHistoryControllerTest.java.md) |
| IT-1, IT-3, P-1 | [`OrderHistoryIT.java.md`](src/test/java/bd/mediwish/catalog/OrderHistoryIT.java.md), [`OrderHistoryAccessIT.java.md`](src/test/java/bd/mediwish/catalog/OrderHistoryAccessIT.java.md), [`OrderHistoryPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/OrderHistoryPerformanceIT.java.md) |

Changed for Ticket 33 (sections appended to the existing mirrors): [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`USER_ORDER_READS`, V3 answers), [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) (`OrderNotFoundException` → `NOT_FOUND`), [UserProfileIT](src/test/java/bd/mediwish/auth/UserProfileIT.java.md) (route inventory), [CheckoutApi](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md) (`history`, `detail`) and [AccountCartApi](src/test/java/bd/mediwish/catalog/AccountCartApi.java.md) (`register(role, mobile, email)`). No new log statement, error code, message or changeset.

## Ticket 30: guest Order tracking

A guest views one Order by Tracking Number and guest password (implementation plan backend, U-B1–U-B6, IT-1–IT-4, P-1). Boundary: [code-architecture](code-architecture.md#ticket-30-guest-order-tracking); data: [db-architecture](db-architecture.md#ticket-30-guest-credential-version).

| Area | Mirror |
| --- | --- |
| Routes | [`GuestOrderController.java.md`](src/main/java/bd/mediwish/order/GuestOrderController.java.md) |
| Body parsing | [`GuestOrderRequests.java.md`](src/main/java/bd/mediwish/order/GuestOrderRequests.java.md) |
| Lookup and read | [`GuestOrderService.java.md`](src/main/java/bd/mediwish/order/GuestOrderService.java.md) |
| Lookup limits | [`GuestLookupLimiter.java.md`](src/main/java/bd/mediwish/order/GuestLookupLimiter.java.md) |
| Access token and cookie | [`GuestOrderAccess.java.md`](src/main/java/bd/mediwish/order/GuestOrderAccess.java.md) |
| Unit tests U-B1–U-B4 | [`GuestOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderRequestsTest.java.md), [`GuestLookupLimiterTest.java.md`](src/test/java/bd/mediwish/order/GuestLookupLimiterTest.java.md), [`GuestOrderAccessTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderAccessTest.java.md), [`GuestOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderServiceTest.java.md) |
| Route security U-B5; controller U-B6; test helpers | [`GuestOrderSecurityTest.java.md`](src/test/java/bd/mediwish/web/GuestOrderSecurityTest.java.md), [`GuestOrderControllerTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderControllerTest.java.md), [`CheckoutApiTest.java.md`](src/test/java/bd/mediwish/catalog/CheckoutApiTest.java.md) |
| IT-1–IT-4, P-1 | [`GuestOrderTrackingIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderTrackingIT.java.md), [`GuestOrderAccessIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderAccessIT.java.md), [`GuestOrderLookupLimitIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderLookupLimitIT.java.md), [`GuestOrderCredentialMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java.md), [`GuestOrderPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderPerformanceIT.java.md) |

Changed for Ticket 30 (sections appended to the existing mirrors): [OrderHistoryRepository](src/main/java/bd/mediwish/order/OrderHistoryRepository.java.md) (`guestCredential`, `guestDetail`), [OrderHistoryViews](src/main/java/bd/mediwish/order/OrderHistoryViews.java.md) (`TrackedOrder`, `GuestCredential`), [TrackingNumbers](src/main/java/bd/mediwish/order/TrackingNumbers.java.md) (`normalize`), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`GUEST_ORDER_ROUTES`), [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) (reused mappings), [TooManyAttemptsException](src/main/java/bd/mediwish/auth/TooManyAttemptsException.java.md), [application.yaml](src/main/resources/application.yaml.md) (`app.guest-orders`), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`027`), [TestDatabase](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md) (limits 1000), [CheckoutApi](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md), [TrackingNumbersTest](src/test/java/bd/mediwish/order/TrackingNumbersTest.java.md) and [OrderNotificationMigrationIT](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md) (upgrade snapshot without the new column). No new log statement, error code or message.

Verification on 2026-12-08, working changes over `1495643`, cluster 55433 with a disposable non-superuser role per run (offline Maven from `backend/`):

- Unit: `.\mvnw.cmd -o test "-Dtest=GuestOrder*Test,GuestLookupLimiterTest,TrackingNumbersTest,CheckoutApiTest" "-Dsurefire.failIfNoSpecifiedTests=false"` passed 41 tests.
- `.\mvnw.cmd -o verify "-Dit.test=GuestOrder*IT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dfailsafe.failIfNoSpecifiedTests=false"` passed 13 integration tests.
- Affected: `.\mvnw.cmd -o verify "-Dtest=CheckoutSecurityTest,SecurityConfigurationTest,OrderHistory*Test,CheckoutControllerTest,ApiExceptionHandlerTest,TrackingNumbersTest,GuestOrder*Test,GuestLookupLimiterTest,CheckoutApiTest" "-Dit.test=OrderHistory*IT,OrderNotification*IT,OrderMigrationIT,PublicCartQuoteIT,CheckoutIT" ...` passed 147 unit tests and 70 of 71 integration tests; `OrderNotificationMigrationIT` failed its `025` upgrade snapshot on the new column (expected), was adjusted, and its rerun passed 4 tests.
- Review round 1 (2026-12-08, over `bb2d61e`): a wall-clock step back no longer lets an expired window behind a live head keep counting, and IT-1 gained a live forged-token positive control for the expired case. `.\mvnw.cmd -o test "-Dtest=GuestLookupLimiterTest,GuestOrderAccessTest,GuestOrderServiceTest"` passed 22 tests; `.\mvnw.cmd -o verify "-Dit.test=GuestOrder*IT" "-Dtest=NONE" ...` passed 13 integration tests.
- Not run: the full `.\mvnw.cmd -o verify` suite and the browser suite (frontend agent). V4 (Argon2 timing parity), V5 (`APP_GUEST_ORDERS_*` binding on a started API) and the T1 contract evidence are deferred to T8 close.

## Ticket 34: staff Order review

Moderator and Admin review of placed Orders and the `PLACED` to `CONFIRMED` transition (implementation plan T2, T4 to T7 backend) in `bd.mediwish.order`, with changeset `034-order-confirmation` and an email-only `ORDER_CONFIRMED` notification. Boundary: [code-architecture](code-architecture.md#ticket-34-staff-order-review); data: [db-architecture](db-architecture.md#ticket-34-order-confirmation).

| Area | Mirror |
| --- | --- |
| Three staff routes | [`StaffOrderController.java.md`](src/main/java/bd/mediwish/order/StaffOrderController.java.md) |
| Query, id and body parsing | [`StaffOrderRequests.java.md`](src/main/java/bd/mediwish/order/StaffOrderRequests.java.md) |
| Reads and the confirm transaction | [`StaffOrderService.java.md`](src/main/java/bd/mediwish/order/StaffOrderService.java.md), [`StaffOrderRepository.java.md`](src/main/java/bd/mediwish/order/StaffOrderRepository.java.md) |
| Staff projection | [`StaffOrderViews.java.md`](src/main/java/bd/mediwish/order/StaffOrderViews.java.md) |
| Unit tests U-B1 to U-B3, U-B5 | [`StaffOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java.md), [`StaffOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderServiceTest.java.md), [`StaffOrderViewsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderViewsTest.java.md), [`StaffOrderControllerTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderControllerTest.java.md) |
| Unit tests U-B4 (notification) | [`ChannelRuleTest.java.md`](src/test/java/bd/mediwish/notification/ChannelRuleTest.java.md), [`OrderMessagesTest.java.md`](src/test/java/bd/mediwish/notification/OrderMessagesTest.java.md) |
| Route security U-B6 | [`StaffOrderSecurityTest.java.md`](src/test/java/bd/mediwish/web/StaffOrderSecurityTest.java.md) |
| IT-34-01 to IT-34-06 | [`StaffOrderIT.java.md`](src/test/java/bd/mediwish/catalog/StaffOrderIT.java.md), [`StaffOrderAccessIT.java.md`](src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java.md), [`OrderConfirmationMigrationIT.java.md`](src/test/java/bd/mediwish/order/OrderConfirmationMigrationIT.java.md), [`StaffOrderPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java.md) |

Changed for Ticket 34 (sections appended or updated in the existing mirrors): [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`STAFF_ORDER_READS`, `STAFF_ORDER_CONFIRM`, V1 answers), [NotificationEventType](src/main/java/bd/mediwish/notification/NotificationEventType.java.md), [ChannelRule](src/main/java/bd/mediwish/notification/ChannelRule.java.md) and [OrderMessages](src/main/java/bd/mediwish/notification/OrderMessages.java.md) (`ORDER_CONFIRMED`), [messages.properties](src/main/resources/messages.properties.md) (two email keys), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`034-order-confirmation`); tests [NotificationStatusSecurityTest](src/test/java/bd/mediwish/web/NotificationStatusSecurityTest.java.md) (V3), [NotificationTestApi](src/test/java/bd/mediwish/catalog/NotificationTestApi.java.md) (event-type parameter), [OrderNotificationMigrationIT](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md) (`orders` compared without `version` and Ticket 30's `guest_credential_version`), [CheckoutApi](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md) (staff calls) and [OrderHistoryIT](src/test/java/bd/mediwish/catalog/OrderHistoryIT.java.md) (C13). No new log statement, error code or `ApiExceptionHandler` mapping.

Verification on 2026-12-08, base `b461002` plus the uncommitted Ticket 34 backend changes (offline Maven from `backend/`, cluster 55433 with a throwaway `TEST_DB_*` role, dropped afterwards): `.\mvnw.cmd -o test "-Dtest=StaffOrderRequestsTest,StaffOrderServiceTest,StaffOrderViewsTest,StaffOrderControllerTest,StaffOrderSecurityTest,ChannelRuleTest,OrderMessagesTest,NotificationStatusSecurityTest,OrderHistorySecurityTest,NotificationWorkerTest,SecurityConfigurationTest"` passed 80 unit tests; `.\mvnw.cmd -o verify "-Dtest=NoSuchTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=StaffOrderIT,StaffOrderAccessIT,OrderConfirmationMigrationIT,StaffOrderPerformanceIT,OrderHistoryIT"` passed `StaffOrderAccessIT` (5), `StaffOrderPerformanceIT` (2) and `OrderHistoryIT` (5); after two test fixes, `-Dit.test=StaffOrderIT,OrderConfirmationMigrationIT,OrderMigrationIT,OrderNotification*IT,OrderHistoryAccessIT` passed 60 integration tests, 0 failed, `BUILD SUCCESS`. Not run here: the full `verify` suite.

## Ticket 44: staff guest-Order lookup

Admin and Moderator search guest Orders by checkout mobile and/or Tracking Number (implementation plan T2, T4 backend) in `bd.mediwish.order`, with changeset `044-guest-order-lookup` (one partial index). Architecture: [code](code-architecture.md#ticket-44-guest-order-lookup), [database](db-architecture.md#ticket-44-guest-order-lookup).

| Area | Mirror |
| --- | --- |
| Search route, parsing, service, SQL, projection | [`GuestOrderSearchController.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchController.java.md), [`GuestOrderSearchRequests.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchRequests.java.md), [`GuestOrderSearchService.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchService.java.md), [`GuestOrderSearchRepository.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchRepository.java.md), [`GuestOrderSearchViews.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchViews.java.md) |
| Unit tests U1 | [`GuestOrderSearchRequestsTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java.md), [`GuestOrderSearchServiceTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderSearchServiceTest.java.md), [`GuestOrderSearchViewsTest.java.md`](src/test/java/bd/mediwish/order/GuestOrderSearchViewsTest.java.md), [`GuestOrderSearchSecurityTest.java.md`](src/test/java/bd/mediwish/web/GuestOrderSearchSecurityTest.java.md) |
| Integration C1 to C12 | [`GuestOrderSearchIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderSearchIT.java.md), [`GuestOrderSearchPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderSearchPerformanceIT.java.md), [`GuestOrderSearchMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java.md), [`GuestOrderSearchRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/GuestOrderSearchRegressionIT.java.md) |

Changed for Ticket 44: [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`STAFF_GUEST_ORDER_SEARCH`), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`044-guest-order-lookup`), test helper [CheckoutApi](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md) (`staffGuestSearch`). No new log statement, error code or `ApiExceptionHandler` mapping.

Verification on 2026-12-08 (unit tests only; the integration tests compile but were not run in this step, they need the throwaway `TEST_DB_*` role): `.\mvnw.cmd -o test "-Dtest=GuestOrderSearch*Test,StaffOrderSecurityTest,NotificationStatusSecurityTest"` passed 25 tests.

## Ticket 45: guest password regeneration

Admin and Moderator regenerate one guest Order's password after recorded manual verification, in `bd.mediwish.order`, with changeset `045-guest-password-regeneration` (table `guest_password_regenerations`). Architecture: [code](code-architecture.md#ticket-45-guest-password-regeneration), [database](db-architecture.md#ticket-45-guest-password-regeneration).

| Area | Mirror |
| --- | --- |
| Route, parsing, service, SQL, answer | [`GuestPasswordController.java.md`](src/main/java/bd/mediwish/order/GuestPasswordController.java.md), [`GuestPasswordRequests.java.md`](src/main/java/bd/mediwish/order/GuestPasswordRequests.java.md), [`GuestPasswordService.java.md`](src/main/java/bd/mediwish/order/GuestPasswordService.java.md), [`GuestPasswordRepository.java.md`](src/main/java/bd/mediwish/order/GuestPasswordRepository.java.md), [`GuestPasswordViews.java.md`](src/main/java/bd/mediwish/order/GuestPasswordViews.java.md) |
| Unit tests | [`GuestPasswordRequestsTest.java.md`](src/test/java/bd/mediwish/order/GuestPasswordRequestsTest.java.md), [`GuestPasswordServiceTest.java.md`](src/test/java/bd/mediwish/order/GuestPasswordServiceTest.java.md), [`GuestPasswordSecurityTest.java.md`](src/test/java/bd/mediwish/web/GuestPasswordSecurityTest.java.md) |
| Integration C1 to C11 | [`GuestPasswordRegenerationIT.java.md`](src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java.md), [`GuestPasswordRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/GuestPasswordRegressionIT.java.md) |

Changed for Ticket 45: [StaffOrderViews](src/main/java/bd/mediwish/order/StaffOrderViews.java.md) and [StaffOrderRepository](src/main/java/bd/mediwish/order/StaffOrderRepository.java.md) (detail `guestAccess`), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`STAFF_GUEST_PASSWORD`), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`045-guest-password-regeneration`), test helper [CheckoutApi](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md) (`regenerateGuestPassword`) and the Ticket 34 tests [StaffOrderIT](src/test/java/bd/mediwish/catalog/StaffOrderIT.java.md), [StaffOrderAccessIT](src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java.md), [StaffOrderSecurityTest](src/test/java/bd/mediwish/web/StaffOrderSecurityTest.java.md), [StaffOrderControllerTest](src/test/java/bd/mediwish/order/StaffOrderControllerTest.java.md), [StaffOrderServiceTest](src/test/java/bd/mediwish/order/StaffOrderServiceTest.java.md), [StaffOrderViewsTest](src/test/java/bd/mediwish/order/StaffOrderViewsTest.java.md), and the Ticket 44 test [GuestOrderSearchMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java.md) (index count scoped to the tables that existed before 044). No new log statement, error code or `ApiExceptionHandler` mapping (`409 ID_CONFLICT` reuses `RecoveryCommandConflictException`).

Verification: not recorded in this page; see the Ticket 45 resolution.

## Ticket 32: guest password email

A guest may give an optional checkout email; while the Admin option is on, the confirmation page can email the just-shown password to that stored address (one immediate send per command, 3 per Order, no retry). Code in `bd.mediwish.order` and the new `bd.mediwish.settings`, with changeset `032-guest-password-email`. Architecture: [code](code-architecture.md#ticket-32-guest-password-email), [store settings](code-architecture.md#store-settings), [database](db-architecture.md#ticket-32-guest-password-email).

| Area | Mirror |
| --- | --- |
| Send: parsing, service, SQL, text, error | [`GuestPasswordEmailRequests.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailRequests.java.md), [`GuestPasswordEmailService.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailService.java.md), [`GuestPasswordEmailRepository.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailRepository.java.md), [`GuestPasswordEmailMessages.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailMessages.java.md), [`PasswordEmailUnavailableException.java.md`](src/main/java/bd/mediwish/order/PasswordEmailUnavailableException.java.md) |
| Admin option | [`StoreSettingsController.java.md`](src/main/java/bd/mediwish/settings/StoreSettingsController.java.md), [`StoreSettingsService.java.md`](src/main/java/bd/mediwish/settings/StoreSettingsService.java.md), [`StoreSettingsRepository.java.md`](src/main/java/bd/mediwish/settings/StoreSettingsRepository.java.md) |
| Unit tests | [`GuestPasswordEmailRequestsTest.java.md`](src/test/java/bd/mediwish/order/GuestPasswordEmailRequestsTest.java.md), [`GuestPasswordEmailServiceTest.java.md`](src/test/java/bd/mediwish/order/GuestPasswordEmailServiceTest.java.md), [`StoreSettingsServiceTest.java.md`](src/test/java/bd/mediwish/settings/StoreSettingsServiceTest.java.md), [`StoreSettingsControllerTest.java.md`](src/test/java/bd/mediwish/settings/StoreSettingsControllerTest.java.md), [`StoreSettingsSecurityTest.java.md`](src/test/java/bd/mediwish/web/StoreSettingsSecurityTest.java.md) |
| Integration C1 to C9, R1 | [`GuestPasswordEmailIT.java.md`](src/test/java/bd/mediwish/catalog/GuestPasswordEmailIT.java.md), [`GuestPasswordEmailRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/GuestPasswordEmailRegressionIT.java.md) |

Changed for Ticket 32: [CheckoutController](src/main/java/bd/mediwish/order/CheckoutController.java.md) (options and send routes, `passwordEmail`), [CheckoutRequest](src/main/java/bd/mediwish/order/CheckoutRequest.java.md), [CheckoutRequests](src/main/java/bd/mediwish/order/CheckoutRequests.java.md), [CheckoutService](src/main/java/bd/mediwish/order/CheckoutService.java.md), [OrderRepository](src/main/java/bd/mediwish/order/OrderRepository.java.md), [PlacementFingerprint](src/main/java/bd/mediwish/order/PlacementFingerprint.java.md), [PlacementOutcome](src/main/java/bd/mediwish/order/PlacementOutcome.java.md), [GuestOrderRequests](src/main/java/bd/mediwish/order/GuestOrderRequests.java.md) (shared pair parsing), [ApiError](src/main/java/bd/mediwish/web/ApiError.java.md) and [ApiExceptionHandler](src/main/java/bd/mediwish/web/ApiExceptionHandler.java.md) (`PASSWORD_EMAIL_UNAVAILABLE`), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [messages.properties](src/main/resources/messages.properties.md), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md); tests [CheckoutControllerTest](src/test/java/bd/mediwish/order/CheckoutControllerTest.java.md), [CheckoutRequestsTest](src/test/java/bd/mediwish/order/CheckoutRequestsTest.java.md), [CheckoutServiceTest](src/test/java/bd/mediwish/order/CheckoutServiceTest.java.md), [PlacementFingerprintTest](src/test/java/bd/mediwish/order/PlacementFingerprintTest.java.md), [PlacementOutcomeTest](src/test/java/bd/mediwish/order/PlacementOutcomeTest.java.md), [CheckoutSecurityTest](src/test/java/bd/mediwish/web/CheckoutSecurityTest.java.md), helper [CheckoutApi](src/test/java/bd/mediwish/catalog/CheckoutApi.java.md), the deliberately extended route inventories [GuestOrderSearchRegressionIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchRegressionIT.java.md) and [GuestPasswordRegressionIT](src/test/java/bd/mediwish/catalog/GuestPasswordRegressionIT.java.md), and the upgrade snapshots that now ignore `guest_email`: [GuestOrderCredentialMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java.md), [OrderNotificationMigrationIT](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md), [OrderConfirmationMigrationIT](src/test/java/bd/mediwish/order/OrderConfirmationMigrationIT.java.md), [GuestOrderSearchMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java.md), [GuestPasswordRegenerationIT](src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java.md). No new log statement.

Verification: not recorded in this page; see the Ticket 32 resolution.

## Ticket 53: health signal tests

Backend tests for Ticket 53, written test-first on 2026-12-09 (E2E plan in the Ticket 53 drafts): worker heartbeat and failure counters, the operations monitor and its alert emails, and Admin/Moderator-only diagnostics. ITs drive `OperationalMonitor.runOnce(now)` and `NotificationWorker.runOnce(now)` with explicit instants. Security alerts are deferred to Ticket 63.

| Area | Mirror |
| --- | --- |
| Unit U-53-01 to U-53-04 | [`AlertRulesTest.java.md`](src/test/java/bd/mediwish/monitoring/AlertRulesTest.java.md), [`AlertBookTest.java.md`](src/test/java/bd/mediwish/monitoring/AlertBookTest.java.md), [`AlertMessagesTest.java.md`](src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java.md), [`MonitoringConfigurationTest.java.md`](src/test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java.md) |
| Unit U-53-05 to U-53-10 | [`OperationalMonitorTest.java.md`](src/test/java/bd/mediwish/monitoring/OperationalMonitorTest.java.md), [`NotificationSignalsTest.java.md`](src/test/java/bd/mediwish/notification/NotificationSignalsTest.java.md), [`OperationsHealthIndicatorTest.java.md`](src/test/java/bd/mediwish/monitoring/OperationsHealthIndicatorTest.java.md), [`OperationsSecurityTest.java.md`](src/test/java/bd/mediwish/web/OperationsSecurityTest.java.md) |
| Shared IT helper | [`MonitoringTestApi.java.md`](src/test/java/bd/mediwish/catalog/MonitoringTestApi.java.md) |
| IT-53-01 to IT-53-05, R-53-01, R-53-06, CT-53-02, S-53-02 | [`OperationalSignalsIT.java.md`](src/test/java/bd/mediwish/catalog/OperationalSignalsIT.java.md) |
| IT-53-06 to IT-53-08, CT-53-03 | [`OperationalAlertIT.java.md`](src/test/java/bd/mediwish/catalog/OperationalAlertIT.java.md) |
| IT-53-09, IT-53-10 privacy | [`DiagnosticsPrivacyIT.java.md`](src/test/java/bd/mediwish/catalog/DiagnosticsPrivacyIT.java.md) |
| IT-53-11, R-53-02, S-53-03 access | [`DiagnosticsAccessIT.java.md`](src/test/java/bd/mediwish/health/DiagnosticsAccessIT.java.md) |
| IT-53-12 performance | [`OperationalSignalsPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/OperationalSignalsPerformanceIT.java.md) |

Changed for Ticket 53 (sections appended to the existing mirrors): [TestDatabase](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md) (monitor off), [NotificationWorkerTest](src/test/java/bd/mediwish/notification/NotificationWorkerTest.java.md) (U-53-08 heartbeat and counters) and [ConfigurationIT](src/test/java/bd/mediwish/health/ConfigurationIT.java.md) (R-53-05, CT-53-04). `HealthIT` is unchanged (R-53-03, S-53-01, CT-53-01).

## Ticket 53: health signals

Operational monitoring in the new `bd.mediwish.monitoring` feature package, worker signals in `notification`, and Admin/Moderator-only Actuator diagnostics (implementation plan in the Ticket 53 drafts; T1 evidence `53.T1-contract-evidence.md` there). No schema change. Boundary: [code-architecture](code-architecture.md#ticket-53-operational-monitoring); read-only tables: [db-architecture](db-architecture.md#ticket-53-operational-monitoring).

| Area | Mirror |
| --- | --- |
| Alerts and rules | [`OperationalAlert.java.md`](src/main/java/bd/mediwish/monitoring/OperationalAlert.java.md), [`AlertRules.java.md`](src/main/java/bd/mediwish/monitoring/AlertRules.java.md), [`AlertBook.java.md`](src/main/java/bd/mediwish/monitoring/AlertBook.java.md), [`AlertMessages.java.md`](src/main/java/bd/mediwish/monitoring/AlertMessages.java.md) |
| Check and health | [`OperationalMonitor.java.md`](src/main/java/bd/mediwish/monitoring/OperationalMonitor.java.md), [`OperationsHealthIndicator.java.md`](src/main/java/bd/mediwish/monitoring/OperationsHealthIndicator.java.md) |
| Configuration | [`MonitoringProperties.java.md`](src/main/java/bd/mediwish/monitoring/MonitoringProperties.java.md), [`MonitoringConfiguration.java.md`](src/main/java/bd/mediwish/monitoring/MonitoringConfiguration.java.md) |
| Worker signals | [`NotificationSignals.java.md`](src/main/java/bd/mediwish/notification/NotificationSignals.java.md) |

Changed for Ticket 53 (sections appended to the existing mirrors): [NotificationWorker](src/main/java/bd/mediwish/notification/NotificationWorker.java.md) (heartbeat and failure counter), [NotificationRepository](src/main/java/bd/mediwish/notification/NotificationRepository.java.md) (`backlog`), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md) (`OPERATIONS_DIAGNOSTICS`), [application.yaml](src/main/resources/application.yaml.md) (Actuator, `logServerErrorDetail`, scheduler pool, `app.monitoring`), [messages.properties](src/main/resources/messages.properties.md) (alert email text) and [.env.example](.env.example.md) (`APP_MONITORING_*`). Test change: [DiagnosticsPrivacyIT](src/test/java/bd/mediwish/catalog/DiagnosticsPrivacyIT.java.md) now expects `204` from the guest lookup (the Ticket 30 contract), not `200`. New log lines: `monitoring.signals.failed exception=<class>`, `monitoring.alert state=<state> alert=<name> routed=<bool>` and `monitoring.alert.email.failed alert=<name> result=<result>`.

Verification on 2026-12-09, revision `c481f66` (code as at `2105b4f`; offline Maven from `backend/`, test cluster on port 55433 with a throwaway `TEST_DB_*` role, dropped afterwards): `.\mvnw.cmd -o test` passed 1736 unit tests, 0 failed. `.\mvnw.cmd -o verify "-Dit.test=OperationalSignalsIT,OperationalAlertIT,DiagnosticsPrivacyIT,OperationalSignalsPerformanceIT,DiagnosticsAccessIT,ConfigurationIT,HealthIT,*Notification*IT,ManualReviewSecurityIT,ManualReviewIT,StaffCategoryIT" "-Dtest=NoSuchUnitTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dfailsafe.failIfNoSpecifiedTests=false"` passed 120 integration tests on `28de4e4`, 0 failed, 0 skipped; after the review round 3 fixes `OperationalSignalsIT` (11, with the HTTP gauge values) and `ConfigurationIT` (23) passed again with `MonitoringConfigurationTest` (8). Frontend checks are recorded in the [frontend index](../../frontend/docs/index.md). Not run: the full `verify` suite (focused runs only).

## Ticket 37: manual Order review

Moderator and Admin approval or rejection of Orders with a line requiring validation (implementation plan T2, T4 to T7 backend), on the Ticket 34 staff classes, with changeset `037-manual-order-review` and the `ORDER_REJECTED` notice. Boundary: [code-architecture](code-architecture.md#ticket-37-manual-order-review); data: [db-architecture](db-architecture.md#ticket-37-manual-review).

| Area | Mirror |
| --- | --- |
| Review state and gate | [`ReviewState.java.md`](src/main/java/bd/mediwish/order/ReviewState.java.md) |
| Routes, parsing, transactions, SQL, projection | [`StaffOrderController.java.md`](src/main/java/bd/mediwish/order/StaffOrderController.java.md), [`StaffOrderRequests.java.md`](src/main/java/bd/mediwish/order/StaffOrderRequests.java.md), [`StaffOrderService.java.md`](src/main/java/bd/mediwish/order/StaffOrderService.java.md), [`StaffOrderRepository.java.md`](src/main/java/bd/mediwish/order/StaffOrderRepository.java.md), [`StaffOrderViews.java.md`](src/main/java/bd/mediwish/order/StaffOrderViews.java.md) |
| Notice | [`NotificationEventType.java.md`](src/main/java/bd/mediwish/notification/NotificationEventType.java.md), [`ChannelRule.java.md`](src/main/java/bd/mediwish/notification/ChannelRule.java.md), [`OrderMessage.java.md`](src/main/java/bd/mediwish/notification/OrderMessage.java.md), [`OrderMessages.java.md`](src/main/java/bd/mediwish/notification/OrderMessages.java.md), [`NotificationRepository.java.md`](src/main/java/bd/mediwish/notification/NotificationRepository.java.md), [`messages.properties.md`](src/main/resources/messages.properties.md) |
| Security and schema | [`SecurityConfiguration.java.md`](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [`db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md) |
| Unit tests U-B1 to U-B7 | [`ReviewStateTest.java.md`](src/test/java/bd/mediwish/order/ReviewStateTest.java.md), [`StaffOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java.md), [`StaffOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderServiceTest.java.md), [`StaffOrderViewsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderViewsTest.java.md), [`ChannelRuleTest.java.md`](src/test/java/bd/mediwish/notification/ChannelRuleTest.java.md), [`OrderMessagesTest.java.md`](src/test/java/bd/mediwish/notification/OrderMessagesTest.java.md), [`NotificationWorkerTest.java.md`](src/test/java/bd/mediwish/notification/NotificationWorkerTest.java.md), [`StaffOrderControllerTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderControllerTest.java.md), [`StaffOrderSecurityTest.java.md`](src/test/java/bd/mediwish/web/StaffOrderSecurityTest.java.md) |
| IT helper | [`ManualReviewTestApi.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewTestApi.java.md), [`ManualReviewTestApiTest.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewTestApiTest.java.md) |
| IT-37-01 to IT-37-09 | [`ManualReviewIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewIT.java.md), [`ManualReviewDispatchGateIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewDispatchGateIT.java.md), [`ManualReviewConcurrencyIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewConcurrencyIT.java.md), [`ManualReviewRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewRegressionIT.java.md), [`ManualReviewSecurityIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewSecurityIT.java.md), [`ManualReviewRecoveryIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewRecoveryIT.java.md), [`ManualReviewNotificationIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewNotificationIT.java.md), [`ManualReviewMigrationIT.java.md`](src/test/java/bd/mediwish/order/ManualReviewMigrationIT.java.md), [`ManualReviewPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/ManualReviewPerformanceIT.java.md) |

Changed for Ticket 37 (sections appended to the existing mirrors): the Ticket 34 tests [StaffOrderIT](src/test/java/bd/mediwish/catalog/StaffOrderIT.java.md) (detail `reviews`), [StaffOrderAccessIT](src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java.md) (V3, seven routes), [StaffOrderPerformanceIT](src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java.md); `CANCELLED` read-back in [OrderHistoryIT](src/test/java/bd/mediwish/catalog/OrderHistoryIT.java.md), [GuestOrderTrackingIT](src/test/java/bd/mediwish/catalog/GuestOrderTrackingIT.java.md) and [GuestOrderSearchIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchIT.java.md); V6 event lists in [NotificationTestApi](src/test/java/bd/mediwish/catalog/NotificationTestApi.java.md) and [GuestPasswordEmailRegressionIT](src/test/java/bd/mediwish/catalog/GuestPasswordEmailRegressionIT.java.md); [ConcurrentDiscountIT](src/test/java/bd/mediwish/catalog/ConcurrentDiscountIT.java.md) (`awaitBlocked` package-private); V4 upgrade snapshots that ignore `contents_revision`: [OrderNotificationMigrationIT](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md), [OrderConfirmationMigrationIT](src/test/java/bd/mediwish/order/OrderConfirmationMigrationIT.java.md), [GuestOrderSearchMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java.md), [GuestOrderCredentialMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java.md), [GuestPasswordEmailIT](src/test/java/bd/mediwish/catalog/GuestPasswordEmailIT.java.md), [GuestPasswordRegenerationIT](src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java.md). No new log statement, error code or `ApiExceptionHandler` mapping.

Verification: unit tests and test-compile only so far (2026-12-09, uncommitted on `ticket-37-manual-review` at `12d5547`); the integration tests are not yet run.

## Ticket 54: environment isolation tests

Backend tests for Ticket 54, written test-first on 2026-12-09 (E2E plan in the Ticket 54 drafts): the required `app.environment` identity (`production` or `testing`), the per-schema database claim of changeset `054-environment-identity`, the identity-keyed storage namespace rule, and isolation between a locally simulated production instance and a testing instance. They compile against the Ticket 54 production classes; verification is recorded under "Ticket 54: environment isolation" below.

| Area | Mirror |
| --- | --- |
| Shared IT helper | [`EnvironmentTestApi.java.md`](src/test/java/bd/mediwish/catalog/EnvironmentTestApi.java.md) |
| IT-54-01 to IT-54-05, CT-54-02, R-54-02, R-54-03, S-54-01 | [`EnvironmentIsolationIT.java.md`](src/test/java/bd/mediwish/catalog/EnvironmentIsolationIT.java.md) |
| CT-54-01, CT-54-03, CT-54-04, R-54-01, R-54-05, S-54-02 | [`ConfigurationIT.java.md`](src/test/java/bd/mediwish/health/ConfigurationIT.java.md) |
| M-54-01 migration | [`EnvironmentIdentityMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/EnvironmentIdentityMigrationIT.java.md) |
| R-54-01 packaged defaults | [`PackagedDefaultsTest.java.md`](src/test/java/bd/mediwish/environment/PackagedDefaultsTest.java.md) |
| U-54-02 namespace rule | [`StorageConfigurationTest.java.md`](src/test/java/bd/mediwish/storage/StorageConfigurationTest.java.md) |
| U-54-01 identity, U-54-02 pre-bean check, U-54-03 claim decision | [`DeploymentEnvironmentTest.java.md`](src/test/java/bd/mediwish/environment/DeploymentEnvironmentTest.java.md), [`EnvironmentConfigurationTest.java.md`](src/test/java/bd/mediwish/environment/EnvironmentConfigurationTest.java.md), [`DatabaseEnvironmentClaimTest.java.md`](src/test/java/bd/mediwish/environment/DatabaseEnvironmentClaimTest.java.md) |

Changed for Ticket 54 (sections appended to the existing mirrors): harness [TestDatabase](src/test/java/bd/mediwish/testsupport/TestDatabase.java.md) (`testing` identity, production variant with a confined `it-prod-` namespace), [TestApplication](src/test/java/bd/mediwish/testsupport/TestApplication.java.md) (`stop`), [CatalogTestApi](src/test/java/bd/mediwish/catalog/CatalogTestApi.java.md), [DiscountTestApi](src/test/java/bd/mediwish/catalog/DiscountTestApi.java.md) and [ProductImageTestApi](src/test/java/bd/mediwish/catalog/ProductImageTestApi.java.md) (identity-aware factories); monitoring label retired in [AlertMessagesTest](src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java.md), [AlertRulesTest](src/test/java/bd/mediwish/monitoring/AlertRulesTest.java.md), [MonitoringConfigurationTest](src/test/java/bd/mediwish/monitoring/MonitoringConfigurationTest.java.md), [OperationalMonitorTest](src/test/java/bd/mediwish/monitoring/OperationalMonitorTest.java.md) and [OperationalAlertIT](src/test/java/bd/mediwish/catalog/OperationalAlertIT.java.md); `regression` tag and blank-secret row in [JwtAccessTokenCodecTest](src/test/java/bd/mediwish/auth/JwtAccessTokenCodecTest.java.md); new table in [GuestPasswordRegenerationIT](src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java.md).

## Ticket 54: environment isolation

The required deployment identity in the new `bd.mediwish.environment` feature package (implementation plan in the Ticket 54 drafts): `app.environment` is exactly `production` or `testing` and is checked before any bean for every application type; changeset `054-environment-identity` adds `environment_identity`, which the first start claims per schema and every later start of the other identity is refused on before any changeset; the storage namespace prefix follows the identity; alert subjects name it. Boundary: [code-architecture](code-architecture.md#ticket-54-environment-isolation); table: [db-architecture](db-architecture.md#ticket-54-environment-identity).

| Area | Mirror |
| --- | --- |
| Identity and pre-bean check | [`DeploymentEnvironment.java.md`](src/main/java/bd/mediwish/environment/DeploymentEnvironment.java.md), [`EnvironmentConfiguration.java.md`](src/main/java/bd/mediwish/environment/EnvironmentConfiguration.java.md) |
| Database claim | [`DatabaseEnvironmentClaim.java.md`](src/main/java/bd/mediwish/environment/DatabaseEnvironmentClaim.java.md), changeset 054 in [`db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md) |

Changed for Ticket 54 (sections appended or edited in the existing mirrors): [StorageConfiguration](src/main/java/bd/mediwish/storage/StorageConfiguration.java.md) (identity-keyed prefix rule and wording), [MonitoringProperties](src/main/java/bd/mediwish/monitoring/MonitoringProperties.java.md) and [MonitoringConfiguration](src/main/java/bd/mediwish/monitoring/MonitoringConfiguration.java.md) (`environment` label and its rule removed), [AlertMessages](src/main/java/bd/mediwish/monitoring/AlertMessages.java.md) (subject names the identity), [FirstAdminProvisioning](src/main/java/bd/mediwish/auth/FirstAdminProvisioning.java.md) (`APP_ENVIRONMENT` required), [application.yaml](src/main/resources/application.yaml.md) (`app.environment`, `app.monitoring.environment` removed), [messages.properties](src/main/resources/messages.properties.md) (`{0}` of the alert subject) and [.env.example](.env.example.md) (`APP_ENVIRONMENT=testing`, `APP_STORAGE_NAMESPACE=test-dev`, `APP_MONITORING_ENVIRONMENT` removed).

Verification on 2026-12-09 and 2026-12-10, revision `9ccad5d` (offline Maven from `backend/`, test cluster on port 55433 with a throwaway `TEST_DB_*` role, dropped afterwards): `./mvnw.cmd -o test` passed 1767 unit tests on the tree before the first commit. At `fd3ae75` the focused unit run (`-Dtest=**/auth/*Test,**/storage/*Test,**/notification/*ConfigurationTest,**/monitoring/*Test,**/order/GuestOrderAccessTest,**/testsupport/*Test,**/web/SecurityConfigurationTest,**/web/BearerAccessTokenFilterTest,**/environment/*Test`) passed 277, and `./mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=EnvironmentIsolationIT,EnvironmentIdentityMigrationIT,ConfigurationIT,OperationalAlertIT,GuestPasswordRegenerationIT,*MigrationIT,HealthIT"` ran 127 integration tests: 125 passed and 2 failed (IT-54-03 and M-54-01) on a wall-clock bound in `EnvironmentTestApi.refusedStart`, a test defect under concurrent load (the refusal itself was `DatabaseEnvironmentClaim.RULE`). Fixed in `639c9ce`, where `EnvironmentIsolationIT` (8), `EnvironmentIdentityMigrationIT` (3) and `ConfigurationIT` (37) passed with 28 environment units; after `9ccad5d` the 29 environment units and `ConfigurationIT` (37) passed. Not run: the full `verify` suite, `-Pcompatibility`, the `-Dgroups=regression` group run, and the 23 other IT classes after `639c9ce`.

Post-merge sanity on `dev` (2026-12-10, merge `e951d9c`, main checkout, test cluster 55433 with a throwaway role, dropped afterwards): `mvnw.cmd -o -q -DskipTests package`, then `mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=EnvironmentIsolationIT,ConfigurationIT,HealthIT" "-Dgroups=sanity"` passed 3 integration tests, 1 each (S-54-01, S-54-02, S-54-03). The probe is recorded in the [frontend index](../../frontend/docs/index.md).

## Ticket 40: dispatch

Moderator and Admin mark a confirmed Order ready with an eligible DeliveryPerson and may reassign it; only the assignee records the pickup, gated by review; changeset `040-dispatch` and the `ORDER_OUT_FOR_DELIVERY` notice. Boundary: [code-architecture](code-architecture.md#ticket-40-dispatch); data: [db-architecture](db-architecture.md#ticket-40-dispatch).

| Area | Mirror |
| --- | --- |
| Rules | [`DispatchRules.java.md`](src/main/java/bd/mediwish/order/DispatchRules.java.md) |
| Staff routes, parsing, transactions, SQL, projection | [`StaffOrderController.java.md`](src/main/java/bd/mediwish/order/StaffOrderController.java.md), [`StaffOrderRequests.java.md`](src/main/java/bd/mediwish/order/StaffOrderRequests.java.md), [`StaffOrderService.java.md`](src/main/java/bd/mediwish/order/StaffOrderService.java.md), [`StaffOrderRepository.java.md`](src/main/java/bd/mediwish/order/StaffOrderRepository.java.md), [`StaffOrderViews.java.md`](src/main/java/bd/mediwish/order/StaffOrderViews.java.md) |
| Delivery routes, parsing, transactions, SQL, projection | [`DeliveryOrderController.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderController.java.md), [`DeliveryOrderRequests.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderRequests.java.md), [`DeliveryOrderService.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderService.java.md), [`DeliveryOrderRepository.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderRepository.java.md), [`DeliveryOrderViews.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderViews.java.md) |
| Notice | [`NotificationEventType.java.md`](src/main/java/bd/mediwish/notification/NotificationEventType.java.md), [`ChannelRule.java.md`](src/main/java/bd/mediwish/notification/ChannelRule.java.md), [`OrderMessages.java.md`](src/main/java/bd/mediwish/notification/OrderMessages.java.md), [`messages.properties.md`](src/main/resources/messages.properties.md) |
| Security and schema | [`SecurityConfiguration.java.md`](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [`db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md) |
| Unit tests | [`DispatchRulesTest.java.md`](src/test/java/bd/mediwish/order/DispatchRulesTest.java.md), [`DeliveryOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderRequestsTest.java.md), [`DeliveryOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderServiceTest.java.md), [`DeliveryOrderViewsTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderViewsTest.java.md), [`DispatchSecurityTest.java.md`](src/test/java/bd/mediwish/web/DispatchSecurityTest.java.md), [`StaffOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderServiceTest.java.md), [`StaffOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java.md), [`StaffOrderViewsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderViewsTest.java.md), [`StaffOrderControllerTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderControllerTest.java.md), [`ChannelRuleTest.java.md`](src/test/java/bd/mediwish/notification/ChannelRuleTest.java.md), [`OrderMessagesTest.java.md`](src/test/java/bd/mediwish/notification/OrderMessagesTest.java.md) |
| IT helper | [`DispatchTestApi.java.md`](src/test/java/bd/mediwish/catalog/DispatchTestApi.java.md), [`DispatchTestApiTest.java.md`](src/test/java/bd/mediwish/catalog/DispatchTestApiTest.java.md) |
| IT-40-01 to IT-40-09 | [`DispatchIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchIT.java.md), [`DispatchGateIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchGateIT.java.md), [`DeliveryOrderViewIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOrderViewIT.java.md), [`DispatchRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchRegressionIT.java.md), [`DispatchSecurityIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchSecurityIT.java.md), [`DispatchConcurrencyIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchConcurrencyIT.java.md), [`DispatchRecoveryIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchRecoveryIT.java.md), [`DispatchPerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchPerformanceIT.java.md), [`DispatchMigrationIT.java.md`](src/test/java/bd/mediwish/order/DispatchMigrationIT.java.md), [`DispatchNotificationIT.java.md`](src/test/java/bd/mediwish/catalog/DispatchNotificationIT.java.md) |

Changed for Ticket 40 (sections appended to the existing mirrors): [StaffOrderIT](src/test/java/bd/mediwish/catalog/StaffOrderIT.java.md) (detail `deliveryPerson`, `assignments`), [StaffOrderAccessIT](src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java.md) (nine routes plus the dispatch routes), [StaffOrderPerformanceIT](src/test/java/bd/mediwish/catalog/StaffOrderPerformanceIT.java.md) (five-statement detail), [ManualReviewTestApi](src/test/java/bd/mediwish/catalog/ManualReviewTestApi.java.md), [NotificationTestApi](src/test/java/bd/mediwish/catalog/NotificationTestApi.java.md), [GuestPasswordEmailRegressionIT](src/test/java/bd/mediwish/catalog/GuestPasswordEmailRegressionIT.java.md), and the upgrade snapshots [OrderNotificationMigrationIT](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md), [GuestOrderSearchMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java.md), [GuestOrderCredentialMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java.md), [ManualReviewMigrationIT](src/test/java/bd/mediwish/order/ManualReviewMigrationIT.java.md), [OrderConfirmationMigrationIT](src/test/java/bd/mediwish/order/OrderConfirmationMigrationIT.java.md). No new log statement, error code or `ApiExceptionHandler` mapping.

Verification on 2026-12-10, branch `ticket-40-dispatch` after merging `dev` (`e541af8`, Ticket 54) at `1cc7e34` plus the migration-IT fixes in `1578b4d` (offline Maven from `backend/`, test cluster 55433, throwaway `TEST_DB_*` role dropped afterwards): `.\mvnw.cmd -o test` 1802 unit tests passed; `.\mvnw.cmd -o verify` with `-Dit.test=*MigrationIT,Environment*IT,Dispatch*IT,DeliveryOrderViewIT,StaffOrder*IT,ManualReview*IT,OrderNotification*IT,GuestPasswordEmailRegressionIT,GuestPasswordRegenerationIT,OperationalAlertIT,ConfigurationIT` ran 266: the 4 failures were upgrade snapshots invalidated by `040-dispatch` now running after `054-environment-identity` (`EnvironmentIdentityMigrationIT` x2, `GuestPasswordRegenerationIT`, `DispatchMigrationIT`); after the test fixes those classes passed 18/18. Before the merge (`b4eeafa`, `1cbd671`): the 54 Ticket 40 ITs passed, 157/158 affected ITs passed (the stale `GuestOrderSearchMigrationIT` index count, fixed in `1cbd671`), and the reordered ready/reassign checks passed 38/38 across `DispatchIT`, `DispatchConcurrencyIT`, `DispatchSecurityIT`, `DispatchRegressionIT`, `StaffOrderIT`, `GuestOrderSearchMigrationIT`.

## Ticket 41: delivery outcomes

The assignee records Delivered or a failed attempt with a note; Moderator and Admin arrange a retry, record the return, or record a failed attempt for an ineligible assignee; changeset `041-delivery-outcomes` and three outcome notices. Boundary: [code-architecture](code-architecture.md#ticket-41-delivery-outcomes); data: [db-architecture](db-architecture.md#ticket-41-delivery-outcomes).

| Area | Mirror |
| --- | --- |
| Rules | [`DispatchRules.java.md`](src/main/java/bd/mediwish/order/DispatchRules.java.md) |
| Staff routes, parsing, transactions, SQL, projection | [`StaffOrderController.java.md`](src/main/java/bd/mediwish/order/StaffOrderController.java.md), [`StaffOrderRequests.java.md`](src/main/java/bd/mediwish/order/StaffOrderRequests.java.md), [`StaffOrderService.java.md`](src/main/java/bd/mediwish/order/StaffOrderService.java.md), [`StaffOrderRepository.java.md`](src/main/java/bd/mediwish/order/StaffOrderRepository.java.md), [`StaffOrderViews.java.md`](src/main/java/bd/mediwish/order/StaffOrderViews.java.md) |
| Delivery routes, parsing, transactions, SQL, projection | [`DeliveryOrderController.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderController.java.md), [`DeliveryOrderRequests.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderRequests.java.md), [`DeliveryOrderService.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderService.java.md), [`DeliveryOrderRepository.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderRepository.java.md), [`DeliveryOrderViews.java.md`](src/main/java/bd/mediwish/order/DeliveryOrderViews.java.md) |
| Notices | [`NotificationEventType.java.md`](src/main/java/bd/mediwish/notification/NotificationEventType.java.md), [`ChannelRule.java.md`](src/main/java/bd/mediwish/notification/ChannelRule.java.md), [`OrderMessages.java.md`](src/main/java/bd/mediwish/notification/OrderMessages.java.md), [`messages.properties.md`](src/main/resources/messages.properties.md) |
| Security and schema | [`SecurityConfiguration.java.md`](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md), [`db.changelog-master.yaml.md`](src/main/resources/db/changelog/db.changelog-master.yaml.md) |
| Unit tests (U-B1 to U-B8) | [`DispatchRulesTest.java.md`](src/test/java/bd/mediwish/order/DispatchRulesTest.java.md), [`StaffOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java.md), [`DeliveryOrderRequestsTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderRequestsTest.java.md), [`StaffOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderServiceTest.java.md), [`DeliveryOrderServiceTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderServiceTest.java.md), [`StaffOrderViewsTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderViewsTest.java.md), [`DeliveryOrderViewsTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderViewsTest.java.md), [`StaffOrderControllerTest.java.md`](src/test/java/bd/mediwish/order/StaffOrderControllerTest.java.md), [`DeliveryOrderControllerTest.java.md`](src/test/java/bd/mediwish/order/DeliveryOrderControllerTest.java.md), [`DispatchSecurityTest.java.md`](src/test/java/bd/mediwish/web/DispatchSecurityTest.java.md), [`ChannelRuleTest.java.md`](src/test/java/bd/mediwish/notification/ChannelRuleTest.java.md), [`OrderMessagesTest.java.md`](src/test/java/bd/mediwish/notification/OrderMessagesTest.java.md) |
| IT helper | [`DeliveryOutcomeTestApi.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeTestApi.java.md), [`DeliveryOutcomeTestApiTest.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeTestApiTest.java.md) |
| IT-41-01 to IT-41-09 | [`DeliveryOutcomeIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeIT.java.md), [`DeliveryOutcomePathIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomePathIT.java.md), [`DeliveryOutcomeViewIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeViewIT.java.md), [`DeliveryOutcomeRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeRegressionIT.java.md), [`DeliveryOutcomeSecurityIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeSecurityIT.java.md), [`DeliveryOutcomeConcurrencyIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeConcurrencyIT.java.md), [`DeliveryOutcomeRecoveryIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeRecoveryIT.java.md), [`DeliveryOutcomePerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomePerformanceIT.java.md), [`DeliveryOutcomeMigrationIT.java.md`](src/test/java/bd/mediwish/order/DeliveryOutcomeMigrationIT.java.md), [`DeliveryOutcomeNotificationIT.java.md`](src/test/java/bd/mediwish/catalog/DeliveryOutcomeNotificationIT.java.md) |

Changed for Ticket 41 (sections appended to the existing mirrors): [StaffOrderIT](src/test/java/bd/mediwish/catalog/StaffOrderIT.java.md) (history `note`), [StaffOrderAccessIT](src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java.md) (twelve staff routes, two delivery outcome routes), [DispatchNotificationIT](src/test/java/bd/mediwish/catalog/DispatchNotificationIT.java.md), [DispatchTestApi](src/test/java/bd/mediwish/catalog/DispatchTestApi.java.md), [DispatchTestApiTest](src/test/java/bd/mediwish/catalog/DispatchTestApiTest.java.md), [NotificationTestApi](src/test/java/bd/mediwish/catalog/NotificationTestApi.java.md) (`eventDeliveries`), [GuestPasswordEmailRegressionIT](src/test/java/bd/mediwish/catalog/GuestPasswordEmailRegressionIT.java.md), and the upgrade snapshots [DispatchMigrationIT](src/test/java/bd/mediwish/order/DispatchMigrationIT.java.md), [ManualReviewMigrationIT](src/test/java/bd/mediwish/order/ManualReviewMigrationIT.java.md), [GuestOrderSearchMigrationIT](src/test/java/bd/mediwish/catalog/GuestOrderSearchMigrationIT.java.md), [GuestPasswordRegenerationIT](src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java.md). No new log statement, error code or `ApiExceptionHandler` mapping.

Verification on 2026-12-10, branch `ticket-41-delivery-outcomes` at `233c54d` plus the uncommitted Ticket 41 backend working tree (offline Maven from `backend/`, test cluster 55433, throwaway `TEST_DB_*` role dropped afterwards with its schemas): `.\mvnw.cmd -o test` 1833 unit tests passed. `.\mvnw.cmd -o verify -Dit.test=DeliveryOutcome*IT,Dispatch*IT,DeliveryOrderViewIT,StaffOrder*IT,ManualReviewMigrationIT,GuestOrderSearchMigrationIT,GuestPasswordRegenerationIT,GuestPasswordEmailRegressionIT,OrderNotification*IT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false -Dfailsafe.failIfNoSpecifiedTests=false -Dspring-boot.repackage.skip=true`: the first run passed `DeliveryOutcomeIT` 11, `DeliveryOutcomeConcurrencyIT` 7 and `DeliveryOrderViewIT` 4, then the shared cluster was restarted by another session and every later class failed to connect (environment block, not a test failure); the rerun of the other classes ran 158 with 1 failure (`StaffOrderIT` still expected history entries without `note`), fixed in the test and rerun 7/7. In all 180 focused ITs pass, including the ten Ticket 41 classes (IT-41-01 to IT-41-09: 11, 6, 4, 5, 5, 7 + 4, 1, 3, 4). Jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`. Not run: the full IT suite and the browser E2E specs.

## Ticket 52: failed customer messages

Moderator and Admin see each Order's customer messages with a staff status and reason, list the Orders with an open failed or uncertain message (`messages=FAILED`) and record "Mark followed up" (who and when); there is no resend. Changeset `052-notification-follow-up`. Boundary: [code-architecture](code-architecture.md#ticket-52-failed-customer-messages); data: [db-architecture](db-architecture.md#ticket-52-notification-follow-up).

| Area | Pages |
|---|---|
| Classification and views | [`CustomerMessageViews.java.md`](src/main/java/bd/mediwish/notification/CustomerMessageViews.java.md) |
| Requests, service, routes | [`CustomerMessageRequests.java.md`](src/main/java/bd/mediwish/notification/CustomerMessageRequests.java.md), [`CustomerMessageService.java.md`](src/main/java/bd/mediwish/notification/CustomerMessageService.java.md), [`StaffCustomerMessagesController.java.md`](src/main/java/bd/mediwish/notification/StaffCustomerMessagesController.java.md) |
| Unit tests (U1) | [`CustomerMessageViewsTest.java.md`](src/test/java/bd/mediwish/notification/CustomerMessageViewsTest.java.md), [`CustomerMessageRequestsTest.java.md`](src/test/java/bd/mediwish/notification/CustomerMessageRequestsTest.java.md), [`CustomerMessageServiceTest.java.md`](src/test/java/bd/mediwish/notification/CustomerMessageServiceTest.java.md), [`StaffCustomerMessagesControllerTest.java.md`](src/test/java/bd/mediwish/notification/StaffCustomerMessagesControllerTest.java.md) |
| IT-52-01 to IT-52-09 | [`NotificationFailureViewIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java.md), [`NotificationFailureExhaustionIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureExhaustionIT.java.md), [`NotificationFailureSecurityIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureSecurityIT.java.md), [`NotificationFailureAlertSeparationIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureAlertSeparationIT.java.md), [`NotificationFailureConcurrencyIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureConcurrencyIT.java.md), [`NotificationFailureRecoveryIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureRecoveryIT.java.md), [`NotificationFailurePerformanceIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailurePerformanceIT.java.md), [`NotificationFailureMigrationIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureMigrationIT.java.md), [`NotificationFailureFollowUpIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureFollowUpIT.java.md) |
| Regression R-52-01 to R-52-03 | [`NotificationFailureRegressionIT.java.md`](src/test/java/bd/mediwish/catalog/NotificationFailureRegressionIT.java.md) |
| Test support | [`NotificationTestApiTest.java.md`](src/test/java/bd/mediwish/catalog/NotificationTestApiTest.java.md) |

Changed for Ticket 52 (sections appended to the existing mirrors): [NotificationRepository](src/main/java/bd/mediwish/notification/NotificationRepository.java.md) (`orderExists`, `customerMessages`, `followUp`), [SecurityConfiguration](src/main/java/bd/mediwish/web/SecurityConfiguration.java.md#ticket-52-customer-messages) (two matchers), [StaffOrderRequests](src/main/java/bd/mediwish/order/StaffOrderRequests.java.md), [StaffOrderRepository](src/main/java/bd/mediwish/order/StaffOrderRepository.java.md), [StaffOrderService](src/main/java/bd/mediwish/order/StaffOrderService.java.md) and [StaffOrderController](src/main/java/bd/mediwish/order/StaffOrderController.java.md) (the `messages=FAILED` filter), [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md) (`052-notification-follow-up`); tests [StaffOrderRequestsTest](src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java.md), [StaffOrderServiceTest](src/test/java/bd/mediwish/order/StaffOrderServiceTest.java.md), [StaffOrderControllerTest](src/test/java/bd/mediwish/order/StaffOrderControllerTest.java.md) (the new queue argument), [NotificationTestApi](src/test/java/bd/mediwish/catalog/NotificationTestApi.java.md) and [StaffOrderAccessIT](src/test/java/bd/mediwish/catalog/StaffOrderAccessIT.java.md) (eleven routes; fourteen once merged with Ticket 41), [OrderNotificationMigrationIT](src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java.md) (the `NO ACTION` check selects the `outbox_events` key), and fixture fixes in [NotificationFailureFollowUpIT](src/test/java/bd/mediwish/catalog/NotificationFailureFollowUpIT.java.md) and [NotificationFailurePerformanceIT](src/test/java/bd/mediwish/catalog/NotificationFailurePerformanceIT.java.md). No new log statement, error code, message key or `ApiExceptionHandler` mapping.

Verification on 2026-12-10, branch `ticket-52-notification-failures` at final revision `00709cf` for the backend (the later commits `09c0430` and `83177bc` change only frontend tests, the follow-up alert's accessible name and their documentation); offline Maven from `backend/`, test cluster 55433 (shared, left running), one throwaway `TEST_DB_*` role with CONNECT and CREATE only, dropped afterwards with no `mw_%` role or schema left. `.\mvnw.cmd -o test`: 1832 unit tests passed. `failsafe:integration-test` with `-Dit.test=NotificationFailure*IT`: 66 run, 0 failures (`NotificationFailureAlertSeparationIT` 5, `ConcurrencyIT` 5, `ExhaustionIT` 8, `FollowUpIT` 13 (after the reordered follow-up `UPDATE`s of `724c561`), `MigrationIT` 4, `PerformanceIT` 4, `RecoveryIT` 4, `RegressionIT` 3, `SecurityIT` 7, `ViewIT` 13). `-Dit.test=*IT -Dgroups=regression` (R-52-01 to R-52-03 and every earlier regression-tagged IT): 243 run, 0 failures. `-Dit.test=OrderNotificationSecurityIT` (R-52-04, untagged rerun): 4/4. Section 12 guards (`OrderNotification*IT,StaffOrder*IT,ManualReview*IT,Dispatch*IT,DeliveryOrder*IT,GuestOrder*IT,OrderHistory*IT,OperationalSignals*IT,OperationalAlertIT,Diagnostics*IT,HealthIT,StaffRole*IT,RoleAuthorizationIT,SessionIT,*MigrationIT,ConfigurationIT`): 349 run, 0 failures. `-Dtest=OperationsSecurityTest,NotificationStatusSecurityTest,NotificationSignalsTest`: 15/15. The jar rebuilt with `-DskipTests package` at `00709cf` (SHA-256 `01C2055FF97E3EA74C3535BC1FCD29A7F708DA7B20A5B7A1BA221B83A44544BD`) served the browser runs recorded in [`frontend/docs/ticket-52-e2e.md`](../../frontend/docs/ticket-52-e2e.md). Not run: `.\mvnw.cmd -o verify` for the whole IT suite (the focused groups above stand in for it until the story close).
