# `SecurityConfiguration.java`

Source: [SecurityConfiguration.java](../../../../../../../src/main/java/bd/mediwish/web/SecurityConfiguration.java)

Stateless servlet security boundary. Hosted cookies must be Secure, and hosted credentialed CORS must list explicit origins. Only exclusively local/test profiles allow insecure cookies and loopback fallback origins. Allowed CORS methods are GET, POST, PUT, DELETE, HEAD and OPTIONS; allowed headers are Authorization, Content-Type and X-XSRF-TOKEN.

The static RoleHierarchy bean declares ADMIN > MODERATOR > DELIVERY_PERSON > CUSTOMER. Spring Security 7.1.1 automatically supplies it to its authorization-manager factory. Staff/profile routes use their minimum role; restricted MFA authorities are outside this hierarchy.

## Route matchers

| Matcher | Routes and use |
| --- | --- |
| `CREDENTIAL_ROUTES` | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/password-reset/request` and `/password-reset/confirm`: public, CSRF-exempt and body-limited. Reset routes ignore Bearer headers. Percent-encoded spellings match as Spring MVC routes them. |
| `MFA_ROUTES` | `POST /api/auth/mfa/enrollment`, `/api/auth/mfa/enrollment/verify`, `/api/auth/mfa/verify`, `/api/auth/mfa/recovery` and `/api/auth/mfa/backup-codes`: Bearer-only, CSRF-exempt and body-limited like sign-in. |
| `USER_PROFILE_READ`, `USER_PROFILE_COMMANDS` | Ticket 11: `GET /api/user/me/profile`; `PUT /api/user/me/profile` and `POST`/`DELETE /api/user/me/mobile-change`. |
| `USER_EMAIL_VERIFICATION_COMMANDS` | `POST /api/user/me/email-verification` and `/email-verification/confirm`: owner-bound Bearer commands, CSRF-exempt and limited to 16 KiB. |
| `ADMIN_USER_SEARCH`, `ADMIN_USER_DETAIL`, `ADMIN_ROLE_CHANGE` | Ticket 08: `POST /api/admin/users/search`, `GET /api/admin/users/*` and `PUT /api/admin/users/*/roles`. |
| `STAFF_CATALOG_READS`, `STAFF_CATALOG_COMMANDS`, `STAFF_PRICING` | Ticket 14: `GET` categories, products and products/*; `POST` categories/products and `PUT` categories/* and products/*; `PUT /api/staff/products/*/pricing`. The catalog `PUT` wildcard matches one segment, so it never captures pricing. |
| `BEARER_COMMAND_ROUTES` | Admin search, role changes, the profile/email-verification commands, catalog commands and pricing. CSRF-exempt because a cross-site page cannot supply the in-memory Bearer header. Every one is bounded to 16 KiB of JSON: the account commands before authentication, the catalog commands after authorization. A bodyless `DELETE` passes the limiter unchanged. |
| `PROTECTED_ROUTES` | Every route that needs a Bearer token: `GET /api/user/me`, `GET /api/staff/me`, the MFA, profile, email-verification, admin and staff catalog routes. `BearerAccessTokenFilter` uses it. |

The catalog wildcard captures exactly one segment and excludes pricing. Explicit ADMIN/MODERATOR lists support an Admin holding only ADMIN before or after the Ticket 08 hierarchy. PROTECTED_ROUTES contains the profile, MFA and all catalog matchers; BearerAccessTokenFilter resolves the current session, roles and MFA on every request. A denied anonymous request gets 401 AUTHENTICATION_REQUIRED and a Bearer challenge; restricted staff gets 403 MFA_REQUIRED; other denied callers get 403 ACCESS_DENIED.

- **CSRF:** `CookieCsrfTokenRepository` with a script-readable `XSRF-TOKEN` cookie at `/api`, `SameSite=Lax`, Secure per the cookie setting, and the raw `X-XSRF-TOKEN` header handler. CSRF is ignored only for `CREDENTIAL_ROUTES`, `MFA_ROUTES` and `BEARER_COMMAND_ROUTES`; refresh, logout and every other unsafe request need the token.
- **Filters:** `BoundedCorsFilter` before `SecurityContextHolderFilter`; one `AuthRequestBodyLimitFilter` after it, bounding the credential, MFA, admin and profile command routes at 16 KiB; `BearerAccessTokenFilter` after `LogoutFilter`; and a second `AuthRequestBodyLimitFilter` after `AuthorizationFilter` for the catalog commands and pricing, so a denied pricing request stays `403` whatever its body size or syntax. All are constructed here, not registered as beans.
- **Authorization:** authorities come from `StaffAccessPolicy` through the bearer filter.

  | Request | Rule |
  | --- | --- |
  | ERROR dispatches, `GET`/`HEAD` liveness and readiness, `POST /api/auth/register\|login\|refresh\|logout`, `GET /api/auth/csrf` | permitted |
  | `POST /api/auth/password-reset/request`, `/password-reset/confirm` | permitted; Bearer headers ignored |
  | `POST /api/auth/mfa/enrollment`, `/enrollment/verify` | either authority `StaffAccessPolicy.MFA_ENROLLMENT` or `StaffAccessPolicy.MFA_REPLACEMENT` |
  | `POST /api/auth/mfa/verify`, `/recovery` | authority `StaffAccessPolicy.MFA_CHALLENGE` |
  | `POST /api/auth/mfa/backup-codes` | role `MODERATOR` or higher |
  | `GET /api/staff/me` | role `MODERATOR` or higher (only a verified staff session has a staff role) |
  | `GET /api/user/me` | role `CUSTOMER` or higher |
  | profile read/commands and email-verification commands | explicitly `CUSTOMER`, `DELIVERY_PERSON`, `MODERATOR` or `ADMIN` (correct with or without the hierarchy) |
  | admin search, detail and role change | role `ADMIN` |
  | `STAFF_PRICING` | role `ADMIN` |
  | `STAFF_CATALOG_READS`, `STAFF_CATALOG_COMMANDS` | explicitly `ADMIN` or `MODERATOR` (correct with or without the hierarchy) |
  | anything else | denied |

- **Errors:** missing authentication is `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer`. A denial is `403 MFA_REQUIRED` for a restricted staff session (one of `StaffAccessPolicy.MFA_AUTHORITIES`) and `403 ACCESS_DENIED` otherwise; an unsafe request without a valid CSRF token is rejected by the CSRF filter with `403`.

`RequestCorrelationFilter` adds correlation and `no-store` headers before this chain. The whole configuration is servlet-conditional, so offline first-Admin provisioning has no web-security beans.

## Verification

`SecurityConfigurationTest` covers the Secure-cookie profile rule, credentialed CORS limits and methods, the local origin fallback, wildcard rejection, the `XSRF-TOKEN` cookie attributes, the role hierarchy, exact catalog wildcard separation, and that the profile, admin and catalog routes are Bearer-protected Bearer commands. `BoundedCorsFilterTest`, `AuthRequestBodyLimitFilterTest`, `ProfileBodyLimitTest` and `BearerAccessTokenFilterTest` cover the installed filters. `CatalogSecurityTest` runs the production chain over every catalog route for each actor, including oversized-body authorization order and `PUT` preflight. `SessionIT`, `HealthIT`, `ProfileIT`, `RoleAuthorizationIT`, `StaffMfaIT`, `StaffMfaRegressionIT`, `StaffRoleIT` and `UserProfilePermissionIT` cover CSRF, route rules, MFA and role denials and error statuses over real HTTP and PostgreSQL.

Ticket 15 adds explicit staff image reads/commands for verified Admin and Moderator. Multipart uploads bypass the JSON limiter and are bounded globally at 3 MiB per file and 4 MiB request. Alt/order JSON remains limited after authorization. Public images permit GET/HEAD only; denied image-path methods get ACCESS_DENIED even for anonymous callers with valid CSRF. All error responses remain no-store.
## Ticket 16 discount routes

STAFF_DISCOUNT_READS is GET /api/staff/discounts; STAFF_DISCOUNT_COMMANDS is POST at that collection, PUT at one id segment, and POST at one id/end. Both require fresh Bearer authentication and ADMIN through an MFA-verified session. Commands are CSRF-exempt and use the body limiter after AuthorizationFilter so denied requests keep their authentication/authorization error for every body size. PUBLIC_PRODUCT_PRICE matches only GET /api/products/*/price, permits anonymous access and stays outside PROTECTED_ROUTES, so Authorization headers do not affect the public read. DiscountSecurityTest executes the production chain; matcher tests pin wildcard separation.
Ticket 12 adds USER_ADDRESSES_READ and USER_ADDRESS_COMMANDS to Bearer-protected routes. Only commands are CSRF-exempt, and commands share the pre-authorization 16 KiB body limit with profile routes. All four roles may access their own book; restricted staff sessions retain MFA_REQUIRED.

Ticket 05 adds public reset POSTs to the credential matcher and verification POSTs to bearer authentication, CSRF exemptions, 16 KiB limits and all-role owner permissions. Restricted staff still require MFA. Reset routes ignore bearer headers.

`RecoverySecurityTest` executes the production chain over every new recovery route and actor, exact body-size boundaries and browser preflights. Controller tests cover strict wire shapes and domain error mappings.

## Ticket 09 recovery authorization

The explicit POST matchers `MFA_RECOVERY_ROUTE` and `MFA_BACKUP_CODES_ROUTE` join `MFA_ROUTES`, so both receive Bearer authentication, the CSRF exemption and the shared 16 KiB JSON limit. Recovery accepts only `MFA_CHALLENGE`; regeneration accepts verified Moderator or Admin through the existing hierarchy. Both enrollment routes also accept `MFA_REPLACEMENT`. Replacement sessions have no role authority and cannot verify the old factor, redeem another backup code or regenerate codes. Restricted callers denied by authorization receive `MFA_REQUIRED`; other authenticated callers receive `ACCESS_DENIED`.

`StaffMfaSecurityTest` runs the production chain without PostgreSQL across all five MFA POST routes and eight actor states. It checks admission, bounded errors, Bearer challenges, CSRF exemption, no-store and request correlation. Valid JSON padded to exactly 16 KiB passes on both new routes; one additional byte is refused before the probe controller. `SecurityConfigurationTest` also guards exact POST matcher membership and the absence of role inheritance for all three restricted authorities.

T4 verification on 2026-10-19, working tree over `13968d1`: `.\mvnw.cmd -o test -Dtest=StaffMfaControllerTest,StaffMfaSecurityTest,SecurityConfigurationTest` passed 39 focused tests; `.\mvnw.cmd -o test` passed all 1,033 backend units with zero failures/errors/skips at 15:00:14 +06:00. Before security wiring, the production-chain/matcher gate had 10 expected failures in 31 tests. A separate controlled controller mutation had 2 expected failures in 8 tests for relaxed exact-key validation and null contactNotice serialization. Exact original controller bytes were restored before the full gate. These targeted faults are distinguished from missing-method compile-red; real HTTP/PostgreSQL/API acceptance is recorded separately.

Ticket 17 adds `PUBLIC_CATALOG_READS`, an explicit GET-only matcher for `/api/categories`, `/api/categories/*/products` and `/api/products/*`. All three are `permitAll` and stay outside `PROTECTED_ROUTES`, so even an invalid Authorization header is ignored. The one-segment Product matcher excludes the inherited `/price` route; unsafe methods still fall through to the normal denial rules. The routes use the public projection records and existing request correlation/error envelope.

## Ticket 13 Admin-profile reads

`ADMIN_PROFILE_SEARCH` explicitly matches POST `/api/admin/users/profile-search`; `ADMIN_PROFILE_DETAIL` explicitly matches GET `/api/admin/users/*/profile`. Both join `PROTECTED_ROUTES` and the ADMIN-only authorization rule. Only search joins `BEARER_COMMAND_ROUTES` and the second body limiter after `AuthorizationFilter`: a denied request keeps 401/403 even with oversized JSON, while an authorized oversized search is 400 INVALID_REQUEST. Existing Ticket 08 routes and their limiter placement are unchanged. Its one-segment GET matcher cannot capture the profile-detail route.

`AdminProfileSecurityTest` runs the production filter chain for all roles and restricted Admin/Moderator enrollment, verification and replacement sessions. It also pins same-token current-role changes, request correlation/no-store and authorization-before-17KiB-body ordering. Real mapping/audit checks remain integration tests.
