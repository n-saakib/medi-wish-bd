# Backend code architecture

This is the living code map for the current Spring Boot backend. Source files
remain authoritative; this page records package ownership, dependency
direction and the observable request boundaries.

**Last reviewed:** 2026-11-30
**Current scope:** health baseline, shared User profile/roles, Ticket 03
password sessions with Bearer, CSRF, CORS and refresh-cookie adapters, and
Ticket 06 first-Admin provisioning, security audit events and the staff route,
Ticket 11 profile editing with password-confirmed email and mobile changes, Ticket 12 saved addresses, Ticket 14 staff catalog, Ticket 15 Product images, Ticket 16 Discounts, Ticket 17 public catalog reads, Ticket 13 audited Admin profile search/detail and Ticket 07 support-assisted Customer account recovery.
**Not in the first release:** one-time codes (mobile or email), staff authenticator MFA, self-service or emailed password reset, email verification and outbound mail or SMS. Staff management beyond the current role workflow and production deployment remain later work; the testing server has [its own page](hosted-testing.md).

Ticket08 adds `bd.mediwish.admin.AdminUserController`: strict JSON commands and UUID reads. It calls `auth.RoleAssignmentService`, which owns the role policy, bounded projections, audit persistence and atomic revocation because it shares the package-private SessionService. The User aggregate exposes one role and rolesVersion over the retained private role collection; PostgreSQL enforces exactly-one at commit. The Spring role hierarchy expands the single authority only at authorization. Password session creation locks the User FOR SHARE, rejects a password hash changed since verification, reads the current role, then writes sessions; bearer authentication holds the same User share lock while reading the current session and role in one transaction, releasing it before route handling; role commands lock actor/target in UUID order before sessions.

## Package and dependency diagram

```mermaid
flowchart LR
    BOOT[MediWishApplication<br/>Spring Boot entry point]

    subgraph USER[bd.mediwish.user — shared User feature]
        UC[UserController<br/>GET /api/user/me]
        UP[UserProfile<br/>safe profile projection]
        IDS[UserIdentifierNormalizer<br/>shared identifier policy]
        US[UserService<br/>validation, Argon2 registration,<br/>uniqueness]
        UR[UserRepository<br/>Spring Data JPA]
        UE[User<br/>users mapping + role collection]
        ROLE[UserRole<br/>CUSTOMER / ADMIN /<br/>MODERATOR / DELIVERY_PERSON]
    end

    subgraph AUTH[bd.mediwish.auth — password sessions]
        AC[AuthController<br/>register/login/csrf/refresh/logout]
        RC[RefreshCookieAdapter<br/>HttpOnly MW_REFRESH cookie]
        AS[AuthenticationService<br/>candidate resolution, startup dummy verifier,<br/>session issue, atomic logout]
        SS[SessionService<br/>family rotation, replay, revocation, locking]
        RR[RevocationReason<br/>stored revoked_reason codes]
        AT[AccessTokenCodec<br/>JwtAccessTokenCodec HS256]
        CU[CurrentUserAuthentication<br/>session + current User/roles]
        PV[PasswordVerifierPolicy<br/>persisted verifier shape]
        CFG[AuthCoreConfiguration + AuthProperties<br/>Argon2 encoder, clock, lifetimes]
        SE[UserSession + refresh generations]
        POL[StaffAccessPolicy<br/>role authority, Super Admin rule]
        FAP[FirstAdminProvisioning<br/>operator command runner]
        FAS[FirstAdminProvisioningService<br/>+ StaffBootstrap singleton]
        AUD[SecurityAuditLog<br/>SecurityAuditEvent]
        CPW[CurrentPasswordConfirmation<br/>Argon2 check + per-User attempt limit]
        CCS[ContactChangeSecurity<br/>audit + other-session revocation]
    end

    PS[ProfileService<br/>bd.mediwish.user]
    PS --> UR
    PS --> CPW
    PS --> CCS
    CPW --> AUD
    CPW --> DB
    CCS --> SS
    CCS --> AUD

    ADMINHTTP[AdminUserController<br/>POST search, GET UUID detail, PUT role]
    ROLECOMMAND[RoleAssignmentService<br/>policy, version, audit, revocation]
    ROLEAUDIT[UserRoleChangeRepository<br/>latest20 actor-joined entries]
    ADMINHTTP --> ROLECOMMAND
    ROLECOMMAND --> UR
    ROLECOMMAND --> SS
    ROLECOMMAND --> POL
    ROLECOMMAND --> ROLEAUDIT
    ROLEAUDIT --> DB

    subgraph STAFF[bd.mediwish.staff — staff route]
        SC[StaffController<br/>GET /api/staff/me]
    end

    subgraph REPORT[bd.mediwish.report — dated reports]
        RPC[ReportController<br/>GET /api/staff/reports/summary<br/>and /summary/export]
        RPS[ReportService<br/>period + summary, read-only]
        RCSV[ReportCsv<br/>BOM, CRLF, per-cell patterns]
    end
    RPC --> RPS
    RPC --> RCSV
    RPS --> DB

    subgraph WEB[bd.mediwish.web — shared HTTP concerns]
        SEC[SecurityConfiguration<br/>CSRF, credentialed CORS,<br/>PROTECTED_ROUTES,<br/>authorization]
        BF[BearerAccessTokenFilter<br/>CurrentUser principal + authorities]
        CORS[BoundedCorsFilter<br/>bounded CORS rejection]
        BODY[AuthRequestBodyLimitFilter<br/>16 KiB credential, profile and Admin JSON]
        EXH[ApiExceptionHandler<br/>domain exceptions to envelope]
        ERR[ApiErrors + ApiError<br/>codes, statuses, envelope]
        ERRCTRL[ApiErrorController<br/>/error fallback]
        CORR[RequestCorrelationFilter<br/>X-Request-ID + no-store]
    end

    subgraph ENVIRONMENT[bd.mediwish.environment — deployment identity]
        ENVCFG[EnvironmentConfiguration<br/>pre-bean app.environment + Liquibase check]
        CLAIM[DatabaseEnvironmentClaim<br/>per-schema claim around migration]
    end

    CONFIG[application.yaml<br/>Datasource, auth, CORS]
    LIQ[Liquibase<br/>versioned schema migrations]
    DB[(PostgreSQL 18)]
    MSG[messages.properties<br/>English backend messages]

    BOOT --> USER
    BOOT --> AUTH
    BOOT --> WEB
    AC -->|register| US
    AC -->|login / refresh / logout| AS
    AC --> RC
    UC --> UP
    US -->|persist and query| UR
    US --> IDS
    UR --> UE
    UE --> ROLE
    AS --> IDS
    AS --> UR
    AS --> SS
    AS --> AT
    AS --> PV
    AS --> UP
    CU --> AT
    CU --> SS
    CU --> UR
    CU --> PV
    CU --> POL
    FAP --> FAS
    FAS --> UR
    FAS --> SS
    FAS --> AUD
    AUD --> DB
    SC --> POL
    SC --> FAS
    BOOT --> STAFF
    SS --> SE
    SS --> RR
    SE --> DB
    CFG --> AS
    CFG --> US
    SEC --> CORS
    SEC --> BODY
    SEC --> BF
    BF --> CU
    EXH -->|auth and user exceptions| ERR
    CORS --> ERR
    BODY --> ERR
    BF --> ERR
    SEC --> ERR
    ERRCTRL --> ERR
    ERR --> MSG
    CORR -.->|wraps every request| SEC
    CONFIG --> CFG
    CONFIG --> SEC
    CONFIG --> LIQ
    CONFIG --> ENVCFG
    ENVCFG --> CLAIM
    CLAIM -.->|before and after migration| LIQ
    CLAIM --> DB
    LIQ --> DB
    UR -->|JPA/Hibernate| DB
```

### Dependency rules

- `bd.mediwish.user` owns the shared User aggregate, role collection,
  registration and the `UserProfile` projection returned by sign-in, refresh
  and `/api/user/me`. `UserController` owns only `/api/user/me` and reads the
  `profile` of the principal by SpEL expression, so `user` depends on no
  other application package.
- `bd.mediwish.auth` owns the `/api/auth` routes, the refresh cookie, session
  state, access tokens, the Argon2 encoder bean, `AuthProperties`, first-Admin
  provisioning, the `staff_bootstrap` singleton, the security audit log and the
  current-password confirmation used by profile contact changes and Admin
  account-recovery commands, support-assisted account recovery and the attempt
  limits (`AttemptWindows`, which `order` also uses, and `PublicAuthLimiter`). Only
  `AuthController` uses `RefreshCookieAdapter`; session services never see
  cookie policy.
- `StaffAccessPolicy` grants `ROLE_<role>` for the User's one current role and
  decides the Super Admin rule. Every role, staff included, gets the normal
  session at sign-in. `CurrentUserAuthentication` applies it on every request.
- `bd.mediwish.staff` owns only `GET /api/staff/me`. It depends on auth for
  the `CurrentUser` principal, `StaffAccessPolicy.isSuperAdmin` and
  `StaffBootstrapRepository`.
- `bd.mediwish.web` owns shared HTTP concerns. It depends on auth only through
  `CurrentUserAuthentication`, `AuthProperties` and the public auth exceptions, and on user only for
  the registration exceptions. It must not parse JWTs,
  hash refresh values, lock session rows or call repositories.
- `ApiError` is the single list of error codes and statuses; every code has
  one `messages.properties` entry. Controllers throw domain exceptions and
  `ApiExceptionHandler` maps them; filters and security handlers write the
  same envelope through `ApiErrors.write`; `ApiErrorController` covers
  everything that reaches `/error`.
- `RequestCorrelationFilter` writes `X-Request-ID` and the default
  `Cache-Control: no-store`. Successful attached public image GET/HEAD responses
  replace that default with `public, max-age=60` in `PublicProductImageController`.
- `CurrentUserAuthentication` is the only current-session/User handoff for
  the bearer filter. Roles are loaded from the current User, never from JWT
  claims. Its transaction locks the User FOR SHARE before the session read,
  preventing an old active-session read from being combined with a newly
  committed staff promotion. The lock
  ends when authentication returns; route handling is outside that transaction.
- `UserRepository.findByIdForUpdate` is the first lock of every profile change
  (provisioning claims `staff_bootstrap` first); `ContactChangeSecurity` and
  `SecurityAuditLog` require an existing transaction.
- `PasswordVerifierPolicy` decides whether a stored verifier is usable
  without hashing; sign-in, refresh and current-user loading fail closed on
  an unusable verifier.
- `SessionService.revokeAllForUser` revokes every session of a User; the
  first-Admin command calls it with `staff-provisioned`. The role-change HTTP command calls it with `role-changed` inside the role/audit/version transaction. `revokeOthersForUser` keeps the submitting session after an email (`email-changed`) or mobile-only (`mobile-changed`) change.
- Liquibase owns schema evolution, including constraints and indexes; JPA
  validates the PostgreSQL schema.

## Current request flows

### Registration and password session

`AuthController` exposes the fixed `/api/auth` routes. Registration and login
are public and CSRF-exempt. Bearer-only JSON commands (profile, address, Admin and staff) are also CSRF-exempt. The CSRF bootstrap is a
safe `GET`. Refresh and logout require the CSRF header and read only the
scoped refresh cookie. The chain applies CORS, then the login/registration
body limit (also applied to Bearer JSON commands), before controller deserialization.

Refresh without a cookie answers `204`: the browser is signed out. Every
refresh `401` clears the cookie. Logout revokes all distinct refresh-cookie
families within one transaction. It locks only the families, in ID order, and
never the refresh-token rows that a refresh locks first, so logouts and
refreshes cannot deadlock. If any revocation fails, the transaction rolls back
as a unit and the cookie is not cleared.

### Staff sign-in

Admins and Moderators sign in exactly like Customers: the session carries the
normal 30-day refresh lifetime and `ROLE_<role>` from the first request. The
login and refresh responses carry `accessToken`, `tokenType`, `expiresIn` and
`user {username, mobile, email, role}` only, where `role` is the one current
role (`CUSTOMER`, `DELIVERY_PERSON`, `MODERATOR` or `ADMIN`); `GET /api/user/me`
returns the same `user` object, rebuilt on every request. A refresh keeps the
session's absolute expiry and re-reads the role, so a removed role takes effect
on the next request.

### First-Admin provisioning

The operator runs the packaged application as a non-web command:
`java -jar target/medi-wish.jar --spring.main.web-application-type=none
--app.provisioning.first-admin-username=<username>`. `FirstAdminProvisioning`
refuses to run inside a web context. In one transaction the service finds the
named User with a usable password verifier, claims the `staff_bootstrap`
singleton (a concurrent run waits on that row), refuses and rolls back when it
was already claimed, an `ADMIN` exists or no such User exists, and otherwise
locks the User, replaces their role with `ADMIN`, revokes the User's sessions
(`staff-provisioned`) and writes an audit event. It logs `provisioned` or
`refused: <reason>` without the username and exits 0 or 1. The bootstrap is
never reopened; the provisioned User is the Super Admin while they hold `ADMIN`.
The command needs `APP_ENVIRONMENT` like a web start (Ticket 54): it is refused
without it, checks the schema owner before Liquibase runs and claims an unclaimed schema after it, like a web start.

### Authenticated profile

```mermaid
sequenceDiagram
    participant B as Browser / API client
    participant S as SecurityFilterChain
    participant F as BearerAccessTokenFilter
    participant C as CurrentUserAuthentication
    participant U as UserController

    B->>S: GET /api/user/me + Bearer access token
    S->>F: PROTECTED_ROUTES match, after LogoutFilter
    F->>C: verify token
    C->>C: transaction: lock User FOR SHARE, check session and current role
    C->>C: StaffAccessPolicy authorities; release User lock before route handling
    alt valid current session
        F-->>S: CurrentUser principal and granted authorities
        S-->>U: authenticated request
        U-->>B: UserProfile
    else role not allowed
        S-->>B: 403 ACCESS_DENIED
    else invalid, expired or revoked
        S-->>B: bounded 401 Bearer challenge
    end
```

## Cross-cutting boundaries

| Boundary | Current implementation | Maintained by |
| --- | --- | --- |
| Startup | Spring Boot, JPA validation and Liquibase. Auth lifetimes must be at least one second; the JWT key is built once from a Base64 secret of at least 32 bytes; non-Secure cookies and the loopback CORS fallback require every active profile to be `local` or `test`; hosted CORS origins must be explicit. The current-password attempt limit and window must be positive. `SecurityConfiguration` loads only in a servlet web application, so the non-web first-Admin command starts without it. | `MediWishApplication`, `application.yaml`, `AuthProperties`, `JwtAccessTokenCodec`, `SecurityConfiguration` |
| Authentication | HS256 access JWTs requiring `iss`, `aud`, `sub`, `sid`, `jti`, `iat`, `exp` and `typ=access+jwt`; opaque refresh families stored as SHA-256 digests; Bearer and cookie serialization at the edge. | `bd.mediwish.auth`, `BearerAccessTokenFilter` |
| Authorization | `GET /api/user/me` needs any of the four roles; `GET /api/staff/me` needs `ADMIN` or `MODERATOR` (Admin through the role hierarchy). Persisted roles become authorities only through `StaffAccessPolicy`. Every denial is `403 ACCESS_DENIED`. Unknown routes are denied. | `SecurityConfiguration`, `StaffAccessPolicy`, `CurrentUserAuthentication`, `UserRole` |
| CSRF/CORS | Cookie CSRF with `XSRF-TOKEN`/`X-XSRF-TOKEN`; explicit credentialed origins with `Authorization`, `Content-Type` and `X-XSRF-TOKEN` headers; rejected origins use the bounded envelope. | `SecurityConfiguration`, `BoundedCorsFilter` |
| Error contract | `{ code, message, requestId }` with English messages; unmapped 4xx become `INVALID_REQUEST`, 429 `TOO_MANY_ATTEMPTS` and 5xx `INTERNAL_ERROR`. Profile contact changes add `CURRENT_PASSWORD_INVALID` (400). Unreadable-JSON and persistence messages never reach responses or logs. | `ApiError`, `ApiErrors`, `ApiExceptionHandler`, `ApiErrorController` |
| Correlation/privacy | One server-generated `X-Request-ID` on every response; default `no-store`, except successful attached public image GET/HEAD uses `public, max-age=60`. Logs contain status and correlation only. Security audit events take the request ID from the MDC and store no passwords, contacts or usernames. | `RequestCorrelationFilter`, `SecurityAuditLog` |
| Operations diagnostics | Actuator `health` and `metrics` only, Admin or Moderator (Ticket 53); liveness and readiness public with status only; scheduled operations check with alert email. | `bd.mediwish.monitoring`, `SecurityConfiguration`, `application.yaml` |
| Database | PostgreSQL 18; Liquibase migrations; Hibernate validation only; every statement bounded by the three-second socket timeout. | `db.changelog-master.yaml`, `application.yaml`, JPA mappings |
| Environment isolation | Required `app.environment` (`production` or `testing`) checked before any bean for every application type; Liquibase must run on the application datasource; the schema is claimed per environment around migration; the storage namespace prefix and alert subject follow the identity (Ticket 54). | `bd.mediwish.environment`, `StorageConfiguration`, `AlertMessages` |

Update this page when a backend package, route, adapter, persistence boundary,
authentication transport or authorization rule changes. Do not diagram planned
one-time-code or order behavior as implemented.

## Ticket 11 profile boundary

ProfileController exposes only GET/PUT /api/user/me/profile, derives ownership from the current Bearer principal, and checks exact JSON keys/types. ProfileRules and IdentifierFormats own pure validation; ProfileService takes the users row lock before mutating and reads through a constructor projection, avoiding an eager role fetch. Changeset 012 adds the optional name/DOB, explicit edit version and closure state. STALE_UPDATE and ACCOUNT_CLOSING use the shared bounded error envelope.

Changing the email or mobile requires `currentPassword`. After the no-op and version checks, `CurrentPasswordConfirmation` verifies it with Argon2 under the User lock: a missing or wrong password is `400 CURRENT_PASSWORD_INVALID` and is counted (only `CurrentPasswordInvalidException` is excluded from rollback); after five wrong attempts by one User within an hour, further attempts get `429 TOO_MANY_ATTEMPTS` without running Argon2. Uniqueness probes follow (`409 DUPLICATE_USER`). A successful change applies immediately, bumps the profile version, clears the counter, audits `EMAIL_CHANGED` and/or `MOBILE_CHANGED` and revokes the User's other sessions while keeping the current one. Name-only, date-only and no-op saves need no password. No message is sent.

## Ticket 14 catalog boundary

`bd.mediwish.catalog` owns pure Product and money rules, Category/Product/history JPA mappings, repositories, and transactional services. Categories and Products are created with PostgreSQL `INSERT ... ON CONFLICT (id) DO NOTHING`; a matching normalized request receives the stored record and a changed payload conflicts. Mutations lock one Product or Category row, reject stale changed intent, and keep history in the same transaction. Product search is paged; history username projections avoid loading each actor's role collection. The shared `bd.mediwish.web` package enforces the staff catalog/pricing route matrix, current-role access, bounded catalog errors and authorized JSON body limits. CatalogController delegates through strict catalog-local request shapes without changing authentication JSON binding.

## Ticket 15 Product images

`bd.mediwish.catalog.ProductImageService` manages image metadata independently of the Product's catalog version/history. Staff image routes require the existing Admin/Moderator policy; the public GET/HEAD route serves only attached image IDs. Multipart input contains the client image UUID, one file, optional alt text and an optional same-Product replacement ID. Neither a storage key nor a remote URL enters that contract.

Inspection validates PNG/JPEG input, 3 MiB and 4096-pixel limits, then re-encodes outside a database transaction. Two decode permits bound concurrent decoding. Mutations lock the Product row, preserve contiguous positions, enforce replay/retired-ID rules, and check the deferred unique-order constraint before committing. Remove and replace delete the previous object synchronously after commit; guarded compensation removes a newly created unreferenced object after rollback. Logged warnings exclude object keys and request data.

`bd.mediwish.storage.ObjectStorage` is the provider boundary: create-only put, optional get and idempotent delete. Since Ticket 79 `app.storage.provider` selects one adapter for all three: `LocalObjectStorage` confines canonical Product-owned keys to the configured root and namespace, and `S3ObjectStorage` keeps them in one private bucket under `<namespace>/`, with the EC2 instance role only and fixed time limits. Images still pass through the backend at the same public address. `StorageConfiguration` checks required settings after singleton construction and refuses local storage outside local/test profiles. Since Ticket 54 the namespace prefix follows the deployment identity, not the profile: `testing` requires `test-`, `production` refuses it, so the two environments never share a namespace directory (roots must still not nest). Servlet-only beans keep the first-Admin offline command independent of image storage. The namespace rule also applies to the S3 key prefix. Pre-signed URLs and orphan sweeping are not built ([operator steps](image-storage-s3.md)).
## Ticket 16 current-pricing boundary

The catalog feature owns Discount entities, command rules/audit repositories, Dhaka calendar, exact-decimal calculator, CurrentPrices and derived Product history. Staff commands reuse pricing authorization, lock one Discount row and commit its audit snapshot atomically. Repeatable-read Product/Discount reads capture the business date once and batch candidate lookup, target labels/counts and usernames. CurrentPrices is the shared immutable-snapshot boundary for carts (the Ticket 23 guest cart quote reads it) and accepted Orders; no Order persistence or background scheduler is added here.

## Ticket 17 public catalog reads

`PublicCatalogService` maps only active Categories with active priced Products and reads fixed 24-item category pages plus active priced Product details. Category-page images and current prices are batched; page and detail reads join `CurrentPrices` in read-only repeatable-read transactions. The response records omit staff state and retain medicine-only fields only for medicines. No schema change is required.

## Ticket 18 homepage offers

`GET /api/discounted-products` is a fourth anonymous public catalog read in `PublicCatalogController`/`PublicCatalogService`. The service reads the Dhaka date once, loads candidate Products (active, priced, with a date-active Discount on the Product or its Category) in one query, prices them through `CurrentPrices` with that date, keeps those with an applied Discount, ranks them in Java by exact saving percentage (then name, then id), cuts to 5 and batches main images for those 5. Cards are the unchanged `PublicProductCard`. No cache, paging or new component.
## Ticket 12 saved-address boundary

bd.mediwish.address owns strict owner-only JSON routes, pure normalization/default/calendar rules, the composite-key entity, native repository and User-locked transactional service. Every mutation takes the User lock before addresses or change rows; reads remain available while closing. Shared web security authorizes all four roles, bounds command bodies and errors, and keeps personal values out of logs. Configured Dhaka week/month counts and address writes share the transaction. Ticket 25's optional save must call create in a separate request after the Order commits.

## Ticket 13 audited profile reads

The admin feature owns AdminProfileRules, six explicit projection/filter/page records, AdminProfileReadRepository, AdminProfileService and AdminProfileAccess persistence. The service reads scalar User/role values and ordered SavedAddress rows, returning only permitted profile fields. Search reads byte-ordered IDs and bounded summaries, restores ID order and drops missing rows rather than loading credential-bearing User entities. Existing role-admin and owner-profile contracts remain separate.

Both business reads use a read-write transaction so a successful private-data response has one committed audit event. An audit failure propagates; no unrecorded profile is returned. Events contain actor/subject identity, enums/counts, time and correlation only. Current-role route authorization is the HTTP adapter's responsibility; the direct service is used by T2's projection/data proof. READ COMMITTED gives one consistent profile row/version but not one snapshot across profile, address and summary statements.

Ticket 13 HTTP entry points are isolated in `admin.AdminProfileController`: POST profile-search and GET one User/profile call `AdminProfileService` with the authenticated actor ID. `web.SecurityConfiguration` explicitly requires Admin and limits the search body after authorization. The existing role-management controller is unchanged; scalar reads and transactional metadata audit remain owned by the admin feature.

## Ticket 19 search boundary

`POST /api/products/search` (`catalog.PublicSearchController`) reads a `JsonNode` body; `PublicSearchRequests` normalizes and bounds it (2–100 characters, page 0–9, exact enums, UUID category) and every failure is `400 INVALID_REQUEST` without echo. `PublicSearchService` is the single search boundary: `ProductRepository.countSearchListed` and `searchListedIds` rank and filter in PostgreSQL with `pg_trgm` `word_similarity` (threshold 0.45, from 4 characters) and LIKE tiers, and compute the current price with a Discount subquery equal to `PriceCalculator` so price buckets and price sorts page correctly; `:today` comes from `DiscountCalendar`. The page's Products (with Category), main images and Discount candidates are then loaded in three batches and mapped with the Ticket 17 `PublicCatalogService.card`, 5 statements per page. `web.SecurityConfiguration.PUBLIC_PRODUCT_SEARCH` permits the route without CSRF or Bearer processing and bounds the body to 16 KiB. The search text is never logged, put in a URL or echoed.

## Ticket 21 catalog import

`bd.mediwish.catalog` reads an uploaded `.csv` (FastCSV) or `.xlsx` (fastexcel-reader, after an archive pre-scan) into a format-neutral `ImportSheet`. `CatalogImportRules` maps the fixed header (also the export header), removes the CSV export's one-`'` guard from a CSV's text cells, and evaluates each row purely, reusing `ProductRules`, `Money` and the active categories; a Moderator's price cells are never validated or applied, only compared with the stored price to count `priceCellsIgnored`. The export's optional `derived.*` columns (Ticket 22.01) are kept apart and never read into a price, field or Discount; the service prices the stored Products once with `CurrentPrices` and counts `derivedCellsIgnored`, the rows whose derived cells differ from `CatalogExportRows.derived` for today. `CatalogImportService.preview` evaluates in a read-only transaction. `apply` claims the import id, refuses an already-applied creating file, locks the update rows' Products in ascending id order, evaluates every row and either rolls back with the problem report or runs each row through the existing `ProductService` commands (updates by id, then creates in file order) and records the counts. Product authorization, version checks and history are therefore unchanged. The import calls package-private `ProductService` import commands (`createForImport`, `updatePricingForImport`, `updateCatalogForImport`, `Propagation.MANDATORY`) that share the single-edit command bodies but return `ProductVersion` instead of building the Product view; single edits (`create`, `updateCatalog`, `updatePricing`) are unchanged. `CatalogImportController` exposes `POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports` (multipart, Admin or Moderator through `STAFF_CATALOG_IMPORT`); it checks catalog access before the strict part check and before reading bytes. `ApiExceptionHandler` maps the import exceptions and the `uk_catalog_imports_creating_file` violation to the `IMPORT_*` codes. Nothing logs file names, cell values or Product names.

## Ticket 22 catalog export boundary

`bd.mediwish.catalog` owns the export: `CatalogExportController` (the route, second-layer `CatalogAuthorization` check and download headers), `CatalogExportService` (one read-only repeatable-read transaction, `ProductRepository.search` in 500-row pages with the persistence context cleared after each page, temporary file deleted on failure) and package-private writers behind `CatalogExportSink`: `CsvExportSink` (FastCSV, BOM, CRLF, formula guard on the eight text columns) and `XlsxExportSink` (fastexcel inline string cells, no guard). `CatalogExportRows` maps rows to the exchange schema, which is the Ticket 21 import template (`CatalogImportRules.COLUMNS` and `TEXT_COLUMNS`), so an exported file imports again with every row UNCHANGED; a CSV import removes the one `'` the CSV guard added, and text that still starts like a formula is refused as `FORMULA`; `ProductService.searchPattern` is shared so export and list search agree. `web.SecurityConfiguration` only adds `Content-Disposition` to the CORS exposed headers; the existing staff catalog read matcher covers the route. Since Ticket 22.01 the file adds five derived columns after the 15 stored ones: each 500-row batch is priced with one `CurrentPrices.forProducts` call on one business date read at the start (also the file-name date), and the derived cells format the result with `AppliedDiscount.value`, exactly as the staff Product list does. The export reads Product, Category and Discount data only, never Users, Orders or credentials, and Discount editor names never reach the file. No schema change for the export.

## Ticket 20 catalog caching

The storefront (Next.js) caches only the four public catalog reads (`/api/categories`, `/api/categories/{id}/products`, `/api/products/{id}`, `/api/discounted-products`) in its in-memory data cache, keyed by `cv={generation}.{version}.{businessDate}` with a 600 s backstop; the backend ignores `cv` and keeps `Cache-Control: no-store` on every JSON response. Search, `GET /api/products/{id}/price`, the version route and every private route are never cached; no CDN is used. `bd.mediwish.catalog.CatalogVersion` owns the counter and `CatalogVersionController` serves `GET /api/catalog/version` (anonymous, `PUBLIC_CATALOG_VERSION`), reading the row and `DiscountCalendar.today()` on every request. `ProductService`, `CategoryService`, `DiscountService` and `ProductImageService` call `markChanged()` exactly where they write a catalog row; `CatalogImportService` is unchanged because the import runs through the `ProductService` write bodies. A Discount reaching its start or end date needs no call: the business date is in the key.

Invariants (E3):

- Bump iff the command wrote a row of `products`, `product_categories`, `discounts` or `product_images`; no-ops, replays and rejected commands do not bump. Once per transaction, so an import bumps once.
- The counter is the last lock a transaction takes (flush first, then the `UPDATE` in `beforeCommit`); catalog writes stay at READ COMMITTED.
- A failed or skipped bump (`DataAccessException`, including a row count other than one) rolls the command back with the existing `500 INTERNAL_ERROR`; there is no outbox or retry.
- **Version before data:** the site reads the version before the data, so the worst race stores newer data under an older key, never older data under a newer key. This needs one primary database with no read replica (Ticket 57 item).
- **Midnight in flight:** a request whose version read returned date D and whose data read runs after Dhaka midnight stores D+1 prices under key D; only requests already in flight with key D can see it.
- `generation` changes when the database is re-created; after a restore the site must be restarted (Ticket 58).

## Ticket 23 guest cart quote

The guest cart lives only in the browser. `POST /api/cart/quote` (`catalog.PublicCartController`) is a stateless, anonymous, read-only pricing route: no table, migration, cookie or cart id. `PublicCartRequests` accepts only `{"lines":[{"productId","quantity"}]}` (0-50 lines, quantity 1-99, UUID ids in either case, no duplicate id) through the existing `CatalogRequests.object` allow-list on the body and on every line, so a client price is `400 INVALID_REQUEST` without echo. `PublicCartService.quote` runs in one read-only `REPEATABLE_READ` transaction: it reads the Dhaka date once, loads the requested Products with their Category in one statement (`ProductRepository.findWithCategoryByIdIn`), keeps active priced ones in memory, prices them with `CurrentPrices.forProducts(listed, today)` and batches main images only when one is listed; cards come from the Ticket 17 `PublicCatalogService.card`. An unknown, inactive or unpriced Product is the same `UNAVAILABLE` line with explicit nulls. `PublicCartViews` computes line and summary money in `BigDecimal` from `EffectivePrice` (per-unit saving times quantity) and sends 2-decimal strings that may exceed the 7-digit `Money` limit. `web.SecurityConfiguration.PUBLIC_CART_QUOTE` permits only `POST` without CSRF or Bearer processing and bounds the body to 16 KiB; `RequestCorrelationFilter` adds `no-store`. Nothing about the cart is logged.

Packaging exception (deliberate): the cart quote is placed in the flat `catalog` package as `PublicCart*` classes, not in its own feature package as `backend/AGENTS.md` asks, because it reuses package-private catalog read code (`PublicCatalogService.card`, the `Public*` records and the `CurrentPrices.forProducts(…, today)` overload); a separate package would need visibility changes. Ticket 24 can extract a `cart` package when it adds account cart persistence.

## Ticket 24 account cart

A signed-in User's cart is stored on the server in the new `bd.mediwish.cart` feature package; the Ticket 23 guest quote stays in `catalog`. `cart.AccountCartController` serves five Bearer routes under `/api/user/me/cart` (read, set a line quantity, remove a line, merge a guest cart, mark prices seen). The owner is always the authenticated principal; no path or body carries a user id. Every command runs its write and then a separate read, so each answer is the freshly committed cart: `{cart, seenPrices, accountState, merge}`, where `cart` is the unchanged Ticket 23 `PublicCartQuote` of the stored lines, `seenPrices` holds the server-recorded price per line, `accountState` is the owner's `ACTIVE` or `CLOSURE_REQUESTED` (added 2026-12-06, so a closing account's cart is read-only from its first read), and `merge` is set only on a merge.

- **Writes** (`AccountCartService`, `READ_COMMITTED`) first lock the User row (`UserRepository.findByIdForUpdate`) and require `ACTIVE` (else `409 ACCOUNT_CLOSING`), so all cart writes of one User are serialized. That makes the 50-line limit (`409 CART_FULL`, new `ApiError`) and once-per-`mergeId` merge race-free without extra locks. A new line needs a listed (active, priced) Product (`404` otherwise); an existing line may change quantity after its Product is unlisted.
- **Merge rules** are the pure `CartMerge.apply`: unlisted guest lines are reported `UNAVAILABLE` and never take a slot; a shared Product sums to at most 99 (`capped`); new lines are appended while the cart has fewer than 50 lines, the rest `CART_FULL`. The outcome is stored in `cart_merges` in the same transaction, and a repeated `mergeId` replays it (`replayed: true`) without reading or writing lines.
- **Seen prices** are only written by `PUT seen-prices`, from `CurrentPrices` for listed lines; client prices are never accepted.
- **Read** is its own read-only `REPEATABLE_READ` transaction that reads the owner's account state (`UserRepository.findById`, a missing User is `401`) and quotes the stored lines through `PublicCartService.quote`; it takes no lock, so a closing account can still read.
- **Parsing** (`AccountCartRequests`) reuses the guest rules (UUID ids in either case, quantity 1-99, at most 50 unique lines, unknown keys refused) and answers `400 INVALID_REQUEST` without echo.
- **Security:** `web.SecurityConfiguration` adds `USER_CART_READ`/`USER_CART_COMMANDS` to the protected Bearer routes for all four roles. Commands are CSRF-exempt as Bearer commands and bounded to 16 KiB. Any other method or path under the prefix stays denied by default (unsafe methods `403 ACCESS_DENIED`, `GET` `401 AUTHENTICATION_REQUIRED`). `RequestCorrelationFilter` adds `no-store`; nothing about the cart is logged.

Public catalog API (plan E14): to reuse the guest rules without copying them, `catalog` now exposes `CatalogRequests.object`/`string`/`uuid`, `PublicCartRequests.lines`/`quantity`/`Line`/limits, `PublicCartService.quote` and the `PublicCartQuote` record (moved out of `PublicCartViews`). The guest quote's behaviour and JSON are unchanged. `cart` depends on `catalog` and `user`; `catalog` does not depend on `cart`.

## Ticket 07 support-assisted account recovery

`bd.mediwish.auth` owns the recovery: pure `AccountRecoveryRules` (who may recover whom, the 12-symbol Crockford code, 30-minute expiry, five wrong codes), the `AccountRecoveryCheck` mapping and repository, and `AccountRecoveryService`. HTTP is split by audience: `admin.AdminAccountRecoveryController` serves `GET` and `POST /api/admin/users/{userId}/account-recovery` (current `ADMIN` role, Bearer, CSRF-exempt, 16 KiB before authorization); `auth.AccountRecoveryController` serves the public `POST /api/auth/account-recovery/complete` (a `CREDENTIAL_ROUTES` member: CSRF-exempt, 16 KiB, Bearer ignored). Both parse a strict `JsonNode` body.

- **Command:** lock actor and target Users in UUID order, recheck the actor's session and current `ADMIN` role and the target (`CUSTOMER`, not self) on the locked rows, then confirm the Admin's own password with the shared `CurrentPasswordConfirmation` counter. A repeated `commandId` replays the metadata without the code; a changed one is `409 ID_CONFLICT`. `VERIFIED` ends the target's live code and stores only the SHA-256 verifier of a new one, returned once (`no-store`). `NOT_VERIFIED` only records the check.
- **Completion:** A well-formed request first takes one of the address's recovery slots (Ticket 77). Argon2 runs before any lock. One transaction locks the User by username, then the live code. A wrong code is counted (the fifth ends it) and audited; an expired code is ended. A right code replaces only the password hash, completes the code, revokes every session (`account-recovery`) and is audited. Every failure is the same `400 RECOVERY_CODE_INVALID`, thrown after the outcome commits.
- **Lock order:** `users`, then `current_password_attempt_limits`, then `account_recovery_checks`, then `user_sessions`.
- **Privacy:** no code, password or contact is logged, audited or returned outside the one command response. Role, contacts, profile version and account state (closure included) are unchanged.

## Ticket 25 COD checkout

The new `bd.mediwish.order` feature package places one durable COD Order per placement identity `(scope, placementId)`. The scope is the User id for an account, or the SHA-256 of the `MW_GUEST_CHECKOUT` cookie for a guest. `order` depends on `catalog` (Product reads, `CurrentPrices`, the shared `PublicCartRequests.lines` rules), `address` (`AddressRules`, saved address reads), `user` (row lock, account state) and `cart` through its one public seam `cart.CheckoutCart`. None of them depends on `order`; `web` only maps its exceptions and routes.

`CheckoutController` serves `GET /api/checkout/delivery-fee`, `POST /api/checkout/guest-binding`, `POST /api/checkout/guest-orders` (anonymous, CSRF, binding cookie) and `POST /api/user/me/orders` (Bearer, any role). `CheckoutService` runs five steps:

1. **Parse** (`CheckoutRequests`): strict keys, COD only, 1–50 lines, `expectedTotal` string, exactly one address source; `400` without echo.
2. **Replay first:** a read of the placement; the same fingerprint (`PlacementFingerprint`) answers `200` with the stored summary, another is `409 PLACEMENT_CONFLICT` with its Tracking Number.
3. **Price** in one read-only `REPEATABLE_READ` transaction (`CheckoutPricing`): line snapshots, items, saving, the configured `DeliveryFee`, total. A missing, inactive or unpriced Product or another total is `409 CHECKOUT_CHANGED`.
4. **Guest password** (guest only): since Ticket 78, `GuestPlacementLimiter` first takes a slot for the order mobile, the binding and the client address (`429 TOO_MANY_ATTEMPTS` when full, after one more replay lookup). The password is then generated and Argon2id-hashed outside any transaction, so the four-connection pool is not held during hashing.
5. **Write** in one `READ_COMMITTED` transaction: for an account, lock the User row, look the placement up again, require `ACTIVE`, require the stored cart to equal the requested lines, read the saved address by `(owner, id)`. Then insert the Order with a fresh Tracking Number (`ON CONFLICT DO NOTHING`; at most five attempts), the lines in one statement, one outbox row and, for an account, empty the cart.

**Lock order:** `users` (account only), then `cart_lines`/`saved_addresses` reads, then the `orders` insert (unique-index waits), then `order_lines`, `outbox_events` and the `cart_lines` delete. A guest placement takes no row lock; the unique indexes settle concurrent requests and the loser answers the winner's Order as a replay without the password.

**Security and privacy:** the guest routes need the CSRF pair and exactly one usable binding cookie (`403 ACCESS_DENIED`); the account route takes the owner from the principal only. Every command is bounded to 16 KiB before authorization. The plain guest password appears once in the `201` answer. Nothing in `order` logs; the request records' `toString` are redacted.

## Ticket 26 Order notifications

The new `bd.mediwish.notification` feature package delivers each committed `outbox_events` row as an SMS, plus an email when the owning account has one, or as a visible failure. It reads `outbox_events`, `orders` and `users` and writes only `notification_deliveries`; nothing in `order` depends on it, and a send never changes or repeats an Order. `web` only routes, authorizes and maps `order.OrderNotFoundException`. Every bean is servlet-only.

`NotificationWorker.runOnce(now)` (scheduled every `poll-interval`) runs isolated steps: recover expired leases as `INTERRUPTED`, fan out new events into `PENDING` rows (one per `ChannelRule` channel, random `DedupeKeys` key), then claim, send and record up to `batch-size` deliveries. Each claim and record is its own short `READ_COMMITTED` transaction and the provider call runs outside any transaction, so a slow provider never holds a connection. `SKIP LOCKED` claims let overlapping workers and processes share rows; the attempt fence in `record` discards a late result. `DeliveryPolicy` is the one retry rule (backoff x4 from 30 s, 1 h cap, 5 attempts; unknown outcomes end `UNKNOWN`, others `FAILED`). External exactly-once is not claimed: the stable dedupe key is the provider-side guard.

`ChannelRule` maps `ORDER_PLACED` to SMS plus email when the owner has one, and (Ticket 34) `ORDER_CONFIRMED` to email only; the Ticket 26 rule "every type includes SMS" became "every type yields at least one channel for each Order its row is written for". `OrderMessages` renders English text at send time from `messages.properties`; `OrderMessage` has no password field. Providers sit behind the public `SmsGateway` and `EmailTransport` ports; only `capture` (JSON files) exists, and `NotificationConfiguration` refuses a web start with another provider, `capture` outside the `testing` environment under any active profile other than `local` or `test` (or with no active profile), a bad directory, a non-positive `batch-size`, `max-attempts`, `poll-interval`, `provider-timeout` or `retry-base`, or `lease <= batch-size x provider-timeout`, one lifecycle phase before the port opens.

`POST /api/staff/orders/notification-status` (Admin and Moderator) returns states, attempts, outcome codes and times for one Tracking Number in one read-only statement. The only log line is `notification.worker.failed step=<step> error=<exception class>`.

## Ticket 33 Order history

The signed-in User's own Order history and Order details are read-only routes in `bd.mediwish.order`, in classes separate from placement (`OrderRepository` and `CheckoutService` are unchanged): `OrderHistoryController` → `OrderHistoryRequests` (parsing) → `OrderHistoryService` (one `readOnly` `REPEATABLE_READ` transaction per read) → `OrderHistoryRepository` (native SQL) → `OrderHistoryViews` (records). `web` only adds the `USER_ORDER_READS` matcher and maps `OrderNotFoundException`.

- **Routes.** `GET /api/user/me/orders?page={n}` and `GET /api/user/me/orders/{orderId}`: Bearer, any role (S6), protected routes but not commands; every answer `no-store`.
- **Owner (D1).** Every query holds `customer_user_id = :userId` with the principal's User id; no route, query key or body names a User, and no query reads contacts, guest columns or saved addresses. Guest Orders have no owner, so they never appear, whatever mobile they share, even after the guest registers.
- **One `404` (D4).** The detail is one statement `WHERE id = :id AND customer_user_id = :userId`; another User's Order, a guest Order, an unknown id and a single-segment id that is not a lower-case canonical UUID (refused before any query) all answer the same `404 NOT_FOUND`. Other path shapes stay with the firewall or deny-by-default.
- **Paging (D5).** Fixed size 20, `page` is the only query key (`0|[1-9][0-9]{0,8}`, else `400`), newest first (`placed_at DESC, id DESC`), count and page in one snapshot; past the end is `200` with `items: []` and the real total, without the page query. Statements per read are fixed (list 2, detail 2; 1 when past the end or not found).
- **Projection (D6).** Only snapshot columns of `orders` and `order_lines`, no join, so later catalog, Discount, address or profile changes never alter an answer; `status` and `paymentMethod` come from their columns. No `actions` field (OQ2).
- **Closure (D7).** The account state is not read: a `CLOSURE_REQUESTED` account reads its whole history; placement stays refused (`409 ACCOUNT_CLOSING`).

No new log statement, error code or message.

## Ticket 30 guest Order tracking

A guest opens one Order with its Tracking Number and guest password, in `bd.mediwish.order` beside the Ticket 33 reads: `GuestOrderController` → `GuestOrderRequests` (parsing) → `GuestOrderService` → `GuestLookupLimiter` (in memory), `OrderHistoryRepository` (`guestCredential`, `guestDetail`, `lines`) and `GuestOrderAccess` (token and cookie) → `OrderHistoryViews.TrackedOrder`. `web` only adds the `GUEST_ORDER_ROUTES` matchers.

- **Routes.** `POST /api/guest-orders/lookup` (CSRF, JSON, 16 KiB) answers `204` with the `MW_GUEST_ORDER` cookie; `GET /api/guest-orders/current` answers the Order; `DELETE /api/guest-orders/current` (CSRF) clears the cookie. Public routes, never Bearer; every answer `no-store`.
- **One failure.** An unknown Tracking Number, a wrong password and an account Order give the same `401 AUTHENTICATION_FAILED`; Argon2 runs against a dummy verifier when no guest Order matched, outside any transaction.
- **Limits.** Per window (`PT10M`): 5 lookups per Tracking Number and client address, 100 per address (IPv6 by `/64`); refused with `429 TOO_MANY_ATTEMPTS` before any read. In memory, per instance, capped at 100,000 entries.
- **Access.** A stateless signed token (`typ` `guest-order+jwt`, own audience, `sub` Order id, `ver` credential version, 30 minutes) in an `HttpOnly`, `SameSite=Strict`, path-scoped session cookie. The read requires the token's exact `guest_credential_version`, so incrementing it (Ticket 45 regeneration) revokes access; a restart does not.
- **Projection.** The Ticket 33 detail snapshot without the Order id; since Ticket 34 its status may be `CONFIRMED`.

No new log statement, error code or message.

## Ticket 34 staff Order review

Staff review and confirmation of placed Orders are new classes in `bd.mediwish.order`, separate from placement and the Ticket 33 history (`OrderRepository`, `CheckoutService` and the history classes are unchanged): `StaffOrderController` → `StaffOrderRequests` (parsing) → `StaffOrderService` (transactions) → `StaffOrderRepository` (native SQL) → `StaffOrderViews` (records). `web` adds the `STAFF_ORDER_READS` and `STAFF_ORDER_CONFIRM` matchers; `notification` gains the `ORDER_CONFIRMED` type, its email-only channel rule and its message keys.

- **Routes (D1, D12).** `GET /api/staff/orders?status=&page=`, `GET /api/staff/orders/{orderId}` and `POST /api/staff/orders/{orderId}/confirm`, all `hasRole(MODERATOR)` (Admin through the hierarchy); the confirm is a CSRF-exempt Bearer command with the post-authorization 16 KiB body limit. Role and session are read live, so a demoted Moderator gets `401` on the next call.
- **Queue (D10).** Only `status` (`PLACED`, `CONFIRMED`, absent for all) and `page`; size 20; Placed oldest first, Confirmed and All newest first; count and page in one `REPEATABLE_READ` snapshot, past the end `200` empty without the page query.
- **Projection (D3, D4).** One projection for Admin and Moderator from `orders`, `order_lines` and `order_status_changes`: order type, fulfillment status, review (`PENDING` when a line requires review) and payment (`COD`, `NOT_COLLECTED`) as separate states, the line and delivery snapshot and the history with the staff actor's username. No customer user id, username, email, saved address or other Order.
- **Confirm (D5 to D7).** The body is exactly `{"version": n}`. One `READ_COMMITTED` transaction locks the Order row; absent is `404`; another version or a status other than `PLACED` is `409 STALE_UPDATE` with no write; otherwise status, version, one audit row (actor, time, request id) and, only for an account whose customer has an email, one `ORDER_CONFIRMED` outbox row, then the re-read detail. Two concurrent confirms make exactly one transition.
- **Ids (D2).** Only a lower-case canonical UUID names an Order; anything else, including `notification-status` on `GET`, is the same `404 NOT_FOUND` before any query.

Statements per request are fixed (queue 2, detail 3, confirm detail + 4 or + 3). No new log statement, error code or `ApiExceptionHandler` mapping; the confirm request id is stored for audit only.

## Ticket 44 guest Order lookup

Staff find guest Orders by saved checkout mobile and/or Tracking Number with new classes in `bd.mediwish.order`, separate from the Ticket 34 queue: `GuestOrderSearchController` → `GuestOrderSearchRequests` (strict parsing and normalization) → `GuestOrderSearchService` (one `REPEATABLE_READ` snapshot) → `GuestOrderSearchRepository` (native SQL) → `GuestOrderSearchViews`. A match is a lookup filter, not proof of ownership (Q37); verification and password regeneration belong to Ticket 45.

- **Route (D1, D2).** `POST /api/staff/guest-orders/search`, `hasRole(MODERATOR)` (Admin through the hierarchy); a CSRF-exempt Bearer command with the post-authorization 16 KiB body limit. POST keeps the mobile and Tracking Number out of URLs and logs.
- **Body (D3 to D5).** `{mobile?, trackingNumber?, page?}`, strict keys; the mobile is normalized to the stored 11 digits (`+880 1711-000000` accepted), the Tracking Number by `TrackingNumbers.normalize`; any invalid or blank filter is `400`.
- **Guest only (D6).** Every statement has `customer_user_id IS NULL`: an account Order never appears and its Tracking Number answers like an unknown one.
- **Result (D7, D8).** Items `id, trackingNumber, placedAt, recipientName, mobile, status, total` read only from `orders`; newest first, 20 per page, count and page in one read-only snapshot, past the end `200` empty without the page query (2 statements, 1 past the end). Contents come from the Ticket 34 detail.

No new log statement, error code or `ApiExceptionHandler` mapping. Mirrors: [`GuestOrderSearchController.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchController.java.md), [`GuestOrderSearchRequests.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchRequests.java.md), [`GuestOrderSearchService.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchService.java.md), [`GuestOrderSearchRepository.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchRepository.java.md), [`GuestOrderSearchViews.java.md`](src/main/java/bd/mediwish/order/GuestOrderSearchViews.java.md).

## Ticket 45 guest password regeneration

Staff regenerate one guest Order's password after manual verification with new classes in `bd.mediwish.order`: `GuestPasswordController` → `GuestPasswordRequests` (strict parsing) → `GuestPasswordService` (one `READ_COMMITTED` transaction) → `GuestPasswordRepository` (native SQL) → `GuestPasswordViews`. It reuses `GuestPasswords` (generation and canonical form) and the Argon2 `PasswordEncoder` of checkout.

- **Route (D1).** `POST /api/staff/orders/{orderId}/guest-password`, `hasRole(MODERATOR)` (Admin through the hierarchy); a CSRF-exempt Bearer command with the post-authorization 16 KiB body limit. The Order is named by UUID only; an account Order is `404` like an unknown one.
- **Command (D2).** `{commandId, credentialVersion, methods, outcome, note}`, strict keys; the note is the recorded reason, stored in the audit row and never logged or echoed.
- **Order of checks (D3 to D6).** Argon2 runs before the transaction. The transaction locks the Order row, then checks replay, then the version (`409 STALE_UPDATE`), then writes. A replay answers without a password even after the version moved; reuse of a command id for another Order, actor or outcome is `409 ID_CONFLICT` through `RecoveryCommandConflictException`.
- **Effect.** `VERIFIED` replaces the verifier and increments `guest_credential_version`, which revokes the old password and every derived tracking token; `NOT_VERIFIED` only audits. The password is returned once in the fresh answer. The audit row holds no secret.
- **Accepted race.** One new command id sent for two different Orders at the same moment can lose at the audit primary key as a `500`; a retry resolves it.
- **Detail.** The Ticket 34 detail carries `guestAccess: {credentialVersion}` for a guest Order and `null` for an account Order, the command's expected version.

No new log statement, error code or `ApiExceptionHandler` mapping. Mirrors: [`GuestPasswordController.java.md`](src/main/java/bd/mediwish/order/GuestPasswordController.java.md), [`GuestPasswordRequests.java.md`](src/main/java/bd/mediwish/order/GuestPasswordRequests.java.md), [`GuestPasswordService.java.md`](src/main/java/bd/mediwish/order/GuestPasswordService.java.md), [`GuestPasswordRepository.java.md`](src/main/java/bd/mediwish/order/GuestPasswordRepository.java.md), [`GuestPasswordViews.java.md`](src/main/java/bd/mediwish/order/GuestPasswordViews.java.md).

## Store settings

`bd.mediwish.settings` holds store-wide options in the single `store_settings` row: `StoreSettingsController` (Admin `GET`/`PUT /api/admin/settings/guest-password-email`, servlet-only) → `StoreSettingsService` (read-only read that joins a caller's transaction; `READ_COMMITTED` locked write only on change, with `updated_at` and `updated_by`) → `StoreSettingsRepository` (native SQL). The service is not servlet-only, because checkout reads the option. No version field: a boolean set has no lost-update hazard. Mirrors: [`StoreSettingsController.java.md`](src/main/java/bd/mediwish/settings/StoreSettingsController.java.md), [`StoreSettingsService.java.md`](src/main/java/bd/mediwish/settings/StoreSettingsService.java.md), [`StoreSettingsRepository.java.md`](src/main/java/bd/mediwish/settings/StoreSettingsRepository.java.md).

## Ticket 32 guest password email

A guest may give an optional checkout email; while the Admin option is on, the confirmation page can email the just-shown password to that stored address once per command. New classes in `bd.mediwish.order`: `GuestPasswordEmailRequests` (strict body) → `GuestPasswordEmailService` (servlet-only, as its `EmailTransport` bean) → `GuestPasswordEmailRepository` (native SQL) and `GuestPasswordEmailMessages` (text and message id); `PasswordEmailUnavailableException` maps to `409 PASSWORD_EMAIL_UNAVAILABLE`.

- **Placement.** `CheckoutRequests` normalizes `email` (guest only); `OrderRepository` stores it in `orders.guest_email`; `PlacementFingerprint` adds it only when given, so older placements keep their fingerprint; the guest `201` adds `passwordEmail` (email given and option on). No other projection or Ticket 26 notification reads the column, so guests stay SMS-only.
- **Routes.** `GET /api/checkout/options` (public) and `POST /api/checkout/guest-orders/password-email` (anonymous, CSRF, binding cookie, pre-authorization body limit, no address key).
- **Order of checks.** Shared Ticket 30 limiter slot; credential under the binding hash (read-only); Argon2 outside transactions; then one locked write: replay (a `SENDING` row reads `UNKNOWN`; another Order's command `409 ID_CONFLICT`), credential version (`401`), email and option (`409`), cap of 3 per Order (`429`), insert `SENDING`.
- **Send.** One `EmailTransport` call outside transactions to the stored address only: `Accepted` `SENT`; `Rejected`, `Unavailable` or a render failure `FAILED`; `Unknown` or an exception `UNKNOWN`. The finish updates only a `SENDING` row; if it fails, or the process dies, the row stays `SENDING`. No retry, worker or job reads these rows.
- **Privacy.** The outcome row holds no recipient, text, password or hash; nothing new is logged.

Mirrors: [`GuestPasswordEmailRequests.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailRequests.java.md), [`GuestPasswordEmailService.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailService.java.md), [`GuestPasswordEmailRepository.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailRepository.java.md), [`GuestPasswordEmailMessages.java.md`](src/main/java/bd/mediwish/order/GuestPasswordEmailMessages.java.md), [`PasswordEmailUnavailableException.java.md`](src/main/java/bd/mediwish/order/PasswordEmailUnavailableException.java.md).

## Ticket 53 operational monitoring

The new `bd.mediwish.monitoring` feature package (servlet-only) watches the running service and emails operators. `notification` exposes only `NotificationSignals` (worker heartbeat, per-step failure counters and a read-only backlog read); `monitoring` depends on it and on the `EmailTransport` port, and nothing depends on `monitoring`. `OperationalMonitor.runOnce(now)` runs every `check-interval`, evaluates `AlertRules` (database unavailable, worker stalled, notifications overdue or exhausted, server errors per interval outside `/actuator`), tracks episodes in the in-memory `AlertBook` and sends one firing and one resolved email per recipient and episode, retrying an unaccepted email at the next check. Emails carry environment, alert, state, since and value only. Security alerts are deferred to Ticket 63; there are no backup alerts in release 1.

Diagnostics: Actuator exposes only `health` and `metrics`; `GET /actuator/health`, `GET /actuator/metrics` and `GET /actuator/metrics/{name}` need Admin or Moderator (`SecurityConfiguration.OPERATIONS_DIAGNOSTICS`), every other `/actuator` path is denied, and the public liveness and readiness probes show status only. The `operations` health component reports the latest check snapshot without querying. Meters: `mediwish.notifications.worker.heartbeat.age`, `mediwish.notifications.worker.failures{step}`, `mediwish.notifications.oldest.age` and `mediwish.notifications.exhausted.recent`, plus the standard `http.server.requests`. Log lines: `monitoring.signals.failed`, `monitoring.alert` and `monitoring.alert.email.failed`, with names and classes only.

## Ticket 37 manual Order review

Moderators and Admins approve or reject Orders that hold a line requiring validation, on the Ticket 34 classes in `bd.mediwish.order` (no new layer): `StaffOrderController` → `StaffOrderRequests` → `StaffOrderService` → `StaffOrderRepository` → `StaffOrderViews`, plus the public enum `ReviewState`. `web` adds the `STAFF_ORDER_REVIEW` matcher; `notification` gains `ORDER_REJECTED`.

- **State (D2).** Derived, never stored: `NOT_REQUIRED` (no flagged snapshot line), else `REJECTED` (a rejection row), else `APPROVED` (an approval for the current `orders.contents_revision`), else `PENDING`. `ReviewState.permitsDispatch()` is the review part of the gate Tickets 39 and 40 will read. A catalog flag change never changes it.
- **Routes (D1, D11, D12).** `POST /api/staff/orders/{orderId}/approve` (`{"version": n}`) and `…/reject` (`{"version": n, "reason": "…"}`), `hasRole(MODERATOR)`, CSRF-exempt Bearer commands with the post-authorization body limit; the queue gains `review=PENDING` (exclusive with `status`, oldest first). The detail gains `reviews` (decision, revision, time, actor, reason).
- **Commands (D5 to D8).** One `READ_COMMITTED` transaction: lock the row, then read the review inputs in a second statement (D7); a missing Order is `404`; another version, a status other than `PLACED`/`CONFIRMED` or a review other than `PENDING` is `409 STALE_UPDATE` with no write. Both bump `version`. Approve writes one `APPROVED` row (no outbox row). Reject sets `CANCELLED` and writes the `REJECTED` row with the reason, a status change and an `ORDER_REJECTED` outbox row at one instant.
- **Reason (D10).** A string, stripped, 1 to 500 UTF-16 units, no control character but line feed. It is shown to staff and sent in the notice; it is never logged (`Reject` and `ReviewEntry` `toString` omit it) and customers and guests see only `CANCELLED`.
- **Notice (D9).** `ORDER_REJECTED` uses the `ORDER_PLACED` channels; the worker reads the reason at send time from `order_reviews` (E14 amended).

No new log statement or error code; rejection is not a money refund (release 1 is cash on delivery).

## Ticket 54 environment isolation

The new `bd.mediwish.environment` feature package gives every process one deployment identity, `app.environment` (`APP_ENVIRONMENT`, no default), exactly `production` or `testing`. `EnvironmentConfiguration` registers a static `BeanFactoryPostProcessor` that runs after the context initializers and before any singleton: it parses the identity (`app.environment must be production or testing`), requires exactly one `SpringLiquibase` definition and no bound `spring.liquibase.url`, `user` or `password` (relaxed binding; `the database claim requires Liquibase on the application datasource`), and registers the `DeploymentEnvironment` singleton. A refused start opens no connection and writes nothing. It applies to web starts and the first-Admin command; Spring profiles stay orthogonal (they still gate local adapters).

`DatabaseEnvironmentClaim` is a `BeanPostProcessor` on the `SpringLiquibase` bean, on a connection from Liquibase's own datasource. Before migration it refuses a Liquibase default schema other than `current_schema()` and a schema whose `environment_identity` row names the other environment (`the database belongs to another environment`), so no changeset runs. After migration it inserts and reads the owner in one transaction under `pg_advisory_xact_lock(54, hashtext(current_schema()))`, refusing a lost first-start race. Database, outbox and delivery work records, sessions, refresh hashes and guest-order grants therefore all belong to one environment: a token from the other environment fails the existing database lookups (`401` or no grant) even with a shared JWT secret, so no token audience changed.

The storage namespace prefix follows the identity (`StorageConfiguration`) and alert emails are labelled with it (`AlertMessages`); `app.monitoring.environment` was removed. Messaging is capture-only: accepted with the `testing` identity, and with `production` only under `local`/`test` profiles. Not exposed in health, info or any route. Release 1 is COD only, so gateway credentials and callbacks are not applicable. Limits: checked at startup and per schema; a fresh or pre-054 schema is claimed by its first start; a manual re-stamp of `environment_identity` bypasses the claim; hosted S3 image storage is Ticket 79; hosted messaging adapters and telemetry tagging are not built.

## Ticket 40 dispatch

Staff mark a confirmed Order ready with an eligible DeliveryPerson, may reassign it while ready, and only the assignee records the pickup, which is gated by review. Staff side on the Ticket 34 classes (`StaffOrderController` → `StaffOrderRequests` → `StaffOrderService` → `StaffOrderRepository` → `StaffOrderViews`); delivery side as `DeliveryOrderController` → `DeliveryOrderRequests` → `DeliveryOrderService` → `DeliveryOrderRepository` → `DeliveryOrderViews`; the shared rules are the pure `DispatchRules`. `web` adds four matchers; `notification` gains `ORDER_OUT_FOR_DELIVERY`.

- **Eligibility (OD1, OD11, D7).** Role exactly `DELIVERY_PERSON` and account `ACTIVE`, read per request. Commands read the target or caller with `UserRepository.findByIdForShare` after the Order row lock, so the lock order is always `orders` then `users` and a racing demotion or closure is serialized.
- **Staff routes.** `POST /api/staff/orders/{orderId}/ready` and `…/assignment` (`{"version": n, "deliveryPersonId": "<uuid>"}`) and `GET /api/staff/delivery-people` (at most 200), Moderator and Admin. Ready (`CONFIRMED → READY_FOR_DELIVERY`) writes the assignee, one assignment row and one status change; reassign writes the assignee and one assignment row; every refusal is `409 STALE_UPDATE` with nothing written; neither consults review or writes a notice. The queue gains the `READY_FOR_DELIVERY` filter and the Review queue includes pending Ready Orders; approve and reject work while Ready. The detail gains `deliveryPerson {username, eligible}` and `assignments`.
- **Delivery routes (TEST-32).** `GET /api/delivery/orders?status=READY_FOR_DELIVERY|OUT_FOR_DELIVERY[&page=n]` (the caller's own, oldest first, 20 per page; empty while ineligible) and `POST /api/delivery/orders/{orderId}/pickup` (`{"version": n}`), DeliveryPerson and higher through the hierarchy. The projection holds recipient, contents (name, sale unit, quantity), `pickupAllowed` and `cashToCollect` only.
- **Pickup (D8, D12).** Order lock → caller `FOR SHARE` → review state; outside visibility is `404`, a stale version, replay or review block `409`; on success `OUT_FOR_DELIVERY` with `dispatched_contents_revision` copied from the locked row, one status change with the assignee as actor and one `ORDER_OUT_FOR_DELIVERY` outbox row (the `ORDER_PLACED` channels).

No new log statement, error code or `ApiExceptionHandler` mapping.

## Ticket 41 delivery outcomes

The assignee records Delivered or a failed attempt with a required note; Moderator and Admin arrange a retry or record the return after a failed attempt, and record a failed attempt for an assignee who is no longer eligible (OD3). Same classes as Ticket 40; `DispatchRules` holds the outcome rules; `notification` gains three notice types.

- **Statuses (D7).** `OUT_FOR_DELIVERY → DELIVERED | FAILED_DELIVERY`; `FAILED_DELIVERY → OUT_FOR_DELIVERY` (retry) `| RETURNED`. Delivered and Returned are terminal; no outcome command changes money, stock, contents or the dispatched snapshot (`payment.state` stays `NOT_COLLECTED`, Ticket 42).
- **Delivery routes.** `POST /api/delivery/orders/{orderId}/delivered` (`{"version": n}`) and `…/failed` (`{"version": n, "note": "…"}`), matcher `DELIVERY_ORDER_OUTCOMES`. D6 order: Order lock → caller `FOR SHARE` → not the eligible assignee of an assigned-status Order is `404`, then a wrong version or a status other than Out `409`. The answer is the delivery item; list items gain `previousAttempt {at, note}` of the latest failed change (staff-recorded included), read in the same statement.
- **Staff routes.** `POST /api/staff/orders/{orderId}/retry` (`{"version", "deliveryPersonId"}`; same or another eligible person, one assignment row only for another), `…/returned` (`{"version"}`) and `…/failed` (`{"version", "note"}`, only for an ineligible assignee), under `STAFF_ORDER_DISPATCH`. Refusals are `409` with nothing written. The queue gains the `FAILED_DELIVERY` filter (oldest first); history entries gain `note`.
- **Note (D24).** 1–500 UTF-16 units after strip, no control character but LF, no lone surrogate (the rejection-reason rule, `StaffOrderRequests.note`); stored on the status change, shown to staff and the assignee only, never in customer views, logs, `toString()` or errors.
- **Notices (OD1).** Each accepted command writes one outbox row in its transaction: `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED`, `ORDER_RETURNED`, or Ticket 40's `ORDER_OUT_FOR_DELIVERY` again on retry, all on the `ORDER_PLACED` channels with the Tracking Number only.

No new log statement, error code or `ApiExceptionHandler` mapping.

## Ticket 52 failed customer messages

Staff see each Order's customer messages and follow up failed or uncertain ones by phone; there is no resend (OQ1). In `notification`: `StaffCustomerMessagesController` → `CustomerMessageRequests` → `CustomerMessageService` → `NotificationRepository`, with the pure `CustomerMessageViews` classification. In `order`: the staff queue gains `messages=FAILED` (`StaffOrderRequests` → `StaffOrderService` → `StaffOrderRepository`). `web` adds two matchers.

- **Read.** `GET /api/staff/orders/{orderId}/customer-messages` (Admin and Moderator): one item per delivery, or a `PENDING` item for a queued event, with its `occurrence` (the event's number within its type for the Order, since Ticket 41 repeats `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED`), staff `status`, bounded `reason`, `attempts`, `updatedAt` and `followedUp {by, at}`; at most 397 items within Ticket 41's 200 History entries. No contact, text, key, raw code or id.
- **Follow-up.** `POST …/customer-messages/follow-up` with 1–200 `(event, channel, occurrence)` triples the staff member saw (inside the shared 16 KiB body limit); one `UPDATE` per triple records who and when on exactly that still-open delivery, then answers the refreshed read. Idempotent; unlisted failures stay open (D12).
- **Failed list.** `GET /api/staff/orders?messages=FAILED`: Orders with an open failure, newest first, in the unchanged queue shape.
- **Separation.** Following up changes no delivery state and does not clear Ticket 53's `NOTIFICATIONS_EXHAUSTED` alert.

No new log statement, error code, message key or `ApiExceptionHandler` mapping.

## Ticket 42 COD collections

Moderator and Admin record the cash actually collected for a Delivered COD Order, separately from the delivery outcome, and void a wrong entry with a reason. Same staff Order classes; `CodCollectionRules` holds the pure rules and `CodCollectionRepository` the `cod_collections` SQL.

- **Routes.** `POST /api/staff/orders/{orderId}/collection` (`{"version", "amount", "collectedAt", "note"}`) and `…/collection/void` (`{"version", "reason"}`), matcher `STAFF_ORDER_COLLECTION` (`hasRole("MODERATOR")`; a DeliveryPerson is `403`, OD1). The queue gains `collection=DUE` (Cash to record: Delivered with no active collection, oldest first), exclusive with `status` and `review`.
- **Check order (C7).** Path id (`404`) → body (`400`: amount string, UTC instant, note or reason) → Order lock `FOR UPDATE` → active collection in a later statement → stale (`409` unless Delivered, at the version, nothing active; void: an active one) → one `now` → time between the pickup minute and `now`, and a note whenever the amount differs from the payable total (`400`, OD3, OD5) → version bump and one insert, or the void columns.
- **Effects.** A record or void bumps the Order version only: no status change, outbox row, stock, discount or Order money change. At most one active collection per Order; corrections void and re-record, rows are never deleted.
- **Detail.** `payment` becomes `{method, state, payable, collected, excess, collections}`; `state` is `COLLECTED` exactly when an active entry exists, `excess = max(0, collected − payable)` (OD10; refunds are Ticket 35's). Customer and delivery projections are unchanged.
- **Privacy (D18).** Amounts, notes and reasons stay out of logs, `toString()` and error bodies.
## Ticket 38 cancellation cutoff

An Admin sets the store-wide cancellation cutoff; a customer or guest cancels an eligible Order themselves before it; Moderator and Admin cancel any pre-dispatch Order with a reason (support). Rejection (Ticket 37) is unchanged.

- **Setting.** `settings` gains the public enum `Cutoff` and `GET`/`PUT /api/admin/settings/cancellation-cutoff` through the existing `StoreSettingsController` → `StoreSettingsService` → `StoreSettingsRepository`. The PUT locks the row, then takes `now`; a change writes the column and one audit row, the same value writes nothing. `settings` still imports nothing from `order`.
- **Rule.** `order/CancellationRules` (pure, beside `DispatchRules`): self-service while Placed, Confirmed or Ready and before the cutoff; the customer view option `SELF_SERVICE`/`SUPPORT`/`NONE`, computed at read time so a cutoff change applies to every open Order without an Order write; staff support from the three pre-dispatch statuses at the expected version, never reading the cutoff.
- **Customer commands.** `POST /api/user/me/orders/{id}/cancel` (`OrderHistoryController` → `OrderHistoryService`) and `POST /api/guest-orders/current/cancel` (`GuestOrderController` → `GuestOrderService`), body exactly `{}`. Each locks the Order with its owner- or grant-scoped lock, then `CustomerCancellation` reads the cutoff `FOR SHARE` (`Propagation.MANDATORY`; lock order Order → settings), re-checks the rule and writes the status, a `by_customer` status change and one `ORDER_CANCELLED` intent at one `now`. A refusal is `409 STALE_UPDATE` with nothing written and no reason, so the cutoff is never revealed; another account's or an unknown Order is `404`, an invalid guest grant `401`.
- **Staff command.** `POST /api/staff/orders/{id}/cancel` with `{version, reason}` (`StaffOrderController` → `StaffOrderRequests.cancel` → `StaffOrderService.cancel`): the reason is stored as the status change's `note`, never logged; one `ORDER_CANCELLED` intent.
- **Projections.** Account `OrderDetail` and guest `TrackedOrder` gain `cancellation` after `status`; the staff history entry gains `byCustomer`. No `version` reaches customers.
- **Notice.** `ORDER_CANCELLED` uses the `ORDER_PLACED` channels and carries only the Tracking Number (the staff reason in the notice is owner-pending, default no).
- **Replay (25-deferred).** A replayed placement answers the stored `status` and `paymentMethod`.

No new log statement, error code or `ApiExceptionHandler` mapping.

## Ticket 39 order revisions

Moderator and Admin record that support agreed with the customer to remove a Product or lower a quantity; the Order stays in its status and the customer and guest views show the current figures beside the original.

- **Command.** `POST /api/staff/orders/{id}/revise` with `{version, changes: [{line, quantity}], note}` (`StaffOrderController` -> `StaffOrderRequests.revise` -> `StaffOrderService.revise`). Only Placed, Confirmed and Ready Orders at the carried version; otherwise `409 STALE_UPDATE`. The twenty-first revision is `409`; an unknown or repeated line, a quantity that is not lower, and an empty result are `400` (all-zero is a cancellation, which uses Ticket 38).
- **Rules.** `RevisionRules` (pure) computes the snapshot, the totals from the accepted line values only (no catalog or price read; the delivery fee is kept) and whether the change is material. `StaffOrderRepository` writes one `order_revisions` row, the line snapshot, the Order counters and one `ORDER_REVISED` outbox row at one instant.
- **Readers.** `RevisionSql` supplies the shared joins; the staff queue and detail, the account history, the guest search and tracking, the delivery view (lines above zero, `cashToCollect`), the Ticket 42 payable and the notification `total` fact read the current figures. The placement answer is unchanged.
- **Projections.** Staff: `revision`, `revisions` (with note and actor), line `line`/`originalQuantity`/`originalLineTotal`, summary `originalTotal`. Customer and guest: line `originalQuantity`, summary `originalTotal`; never the note, actor or revision list.
- **Notice.** `ORDER_REVISED` uses the `ORDER_PLACED` channels and carries only the Tracking Number.

No new log statement or error code; the note is never logged.

## Ticket 35 refund requests

Customers and guests ask for their collected cash back; Moderator and Admin approve (an amount) or reject (a reason). Nothing pays money: an approval records an obligation that Ticket 36 completes. `RefundRules` holds the pure section 5 arithmetic, `RefundRequestRepository` the `refund_requests` SQL, `RefundService` the customer submits and `StaffOrderService.reviewRefund` the review; `CustomerPayments` adds the customer `payment` to the account and guest reads.

- **Routes.** `POST /api/user/me/orders/{orderId}/refund-request` (any signed-in role, Bearer) and `POST /api/guest-orders/current/refund-request` (guest cookie plus CSRF), body `{"reason"}`; `POST /api/staff/orders/{orderId}/refund/review` (Moderator and Admin), body `{"version", "outcome", "amount"?, "reason"}`; the staff queue gains `refund=PENDING` (oldest request first), exclusive with every other filter.
- **Submit.** Order lock (account `404`, guest `401`) → open request (answered as is, nothing written) → active collection (none: `409`) → one `CUSTOMER` request of C − R, the version bump and one `REFUND_REQUESTED` intent at one instant. The answer is the account detail or tracked Order read under the same lock.
- **Review (A4).** Lock (`404`) → the actor's own Order (`403 ACCESS_DENIED`, wrong-role body, OD13) → version (`409`) → a pending request (`409`) → bounds `floor ≤ amount ≤ C − R` (`400`; the floor is the excess for a customer request while no excess request was opened for the active collection, OD23). Each decision writes the request, the bump and one intent; a rejection then opens the deferred excess request when the active collection has an unclaimed excess (OD21).
- **Collections.** A record above the payable total opens a pending `COLLECTION_EXCESS` request (no intent) unless a request is open; a void is refused (`400`) while an approved obligation is open, withdraws a pending excess request and leaves a pending customer request pending.
- **Views.** Staff `payment` gains `refunded`, `openRefund`, `refundable`, `minApproval`, `ownOrder` and `refunds`; the customer detail and tracked Order gain `payment {paid, canRequestRefund, refund}`.
- **Notices.** `REFUND_REQUESTED`, `REFUND_APPROVED` (plain amount) and `REFUND_REJECTED` (reason) use the Order-placed channels; subjects hold only the Tracking Number.
- **Privacy.** Reasons, amounts and customer ids stay out of logs, `toString()` and error bodies. One new `ApiExceptionHandler` mapping (`OwnOrderRefundReviewException` → `ACCESS_DENIED`); no new log statement or error code.
- **Guest access boundary (Ticket 30 D13, known).** `DELETE /api/guest-orders/current` only clears the browser's cookie; `GuestOrderAccess.verify` is stateless, so a copy of the token stays valid until `exp` (`app.guest-orders.access-lifetime`, default 30 minutes) or a credential regeneration. Under Ticket 35 such a copy can also submit the Order's one refund request (staff-reviewed, idempotent while one is open). Ticket 35 does not change guest access; a shorter lifetime or server-side revocation would be a new decision.

## Ticket 36 completed refunds

Moderator and Admin record that an approved Refund was handed back; the system moves no money. `R` is `SUM(refunds.amount)` per Order and the one completed-refunds figure (D11): an approval is never in `R`.

- **Route.** `POST /api/staff/orders/{orderId}/refund/record` (Bearer, Moderator or Admin, JSON), body exactly `{version, amount, refundedOn, reference, note}`; the queue filter `refund=APPROVED` is the "Refunds to send" list, oldest approval first.
- **Record (A6, one transaction, `READ_COMMITTED`).** Order lock (`404`) -> own Order (`403`, wrong-role body, D9) -> version (`409`) -> an `APPROVED` request (`409`; no idempotency key, a replay is `409`) -> the active collection (none is a fault, `500`) -> bounds: floor `max(0.01, min(unreturned excess, approved))` <= amount <= approved, a note when the amount is below the approval (`400`) -> the money date on the Asia/Dhaka calendar between the day of the collection and today (`400`, never the JVM zone) -> the D6 backstop `R + amount <= collection` (fault) -> one `refunds` row, the request becomes `COMPLETED` (the approval columns stay), `orders.version` + 1 and one `REFUND_COMPLETED` outbox row, all at one microsecond instant (D15). The unrecorded rest of the approval closes with the request.
- **Invariants.** One Refund per request (`uk_refunds_request`); `R <= collected` always (D6); at most one open request per Order (Ticket 35); the Refund row is insert-only.
- **Ticket 35 math (D12, D13).** The OD23 floor and the deferred-excess request use the unreturned excess `max(0, excess - R)`, so excess already handed back is not asked for again; the cap is C - R; a void stays refused once `R > 0`. A customer or guest can request again while C - R > 0 and no request is open.
- **Views.** Staff `payment.refunded` is `R`; each `COMPLETED` entry carries `refund {amount, refundedOn, reference, note, recordedBy, recordedAt}` last; `minApproval` is non-null exactly while an entry is open (the approval floor for a pending one, the record floor for an approved one). The customer and guest `payment` gains `refunded`, and the request shows as `REFUNDED` with the Refund amount and `refundedOn`; the reference and note are staff-only.
- **Statements.** Staff read gets `R` through the list join of `refunds`, the customer read through a scalar sub-select, so detail counts stay flat; submit and void add one `completedSum` read, approve one, reject one only when the raw excess is positive; a submit while a request is open adds none.
- **Notice.** `REFUND_COMPLETED` (SMS always, email when the account has one, guest SMS only) states the Tracking Number and the Refund's amount; never the reference, note, date or staff name.
- **Privacy.** Reference, note, amounts and dates stay out of logs, `toString()` and error bodies; no new error code or log statement.

## Ticket 43 cancellation requests after dispatch

A Moderator or Admin records that a customer (or the store) asked to cancel an Order that is already Out for delivery or Failed, coordinates with the delivery person through short notes, and the real outcome is whatever the Order does next. Same classes as Tickets 40 and 41; `CancellationRules` holds the request rules and `DispatchRules.returned` the widened Returned rule.

- **Request (D3, D4).** `POST /api/staff/orders/{orderId}/cancellation-request` (`{"version", "reason": "CUSTOMER_REQUEST" | "STORE_CAUSED", "note"}`), matcher `STAFF_ORDER_CANCELLATION_REQUEST`. Lock, read whether a request exists, check Out or Failed at the version with no request (else `409`), insert one row at `version + 1`, `bumpVersion`, answer the staff detail. It changes no status, money, line, review or assignment and writes no outbox row, so the customer gets no notice and the assignee's Delivered and failed commands are unchanged (AC4).
- **Coordination notes (D19).** `POST .../cancellation-request/notes` (`{"version", "note"}`), matcher `STAFF_ORDER_CANCELLATION_NOTE`: only while a request exists and the Order is still Out or Failed, at most 20 notes, each one insert and a version bump.
- **Outcome derived (D5).** There is no outcome column: `cancellationRequest.outcome` is `null` while Out or Failed, `DELIVERED` or `RETURNED` once the Order reaches that status (`CancellationRules.requestOutcome`).
- **Returned from Out (D7).** Staff `POST .../returned` now also accepts an Out Order, only when a request exists (the request is read only for an Out Order); the status change is written from `OUT_FOR_DELIVERY`, with the same single `ORDER_RETURNED` outbox row. Collection and refund are untouched (release 1 is COD only).
- **Views (D9, D10).** The customer and guest `cancellation` option is `REQUESTED` for Out and Failed Orders with a request (replacing `SUPPORT`), with no reason, note or actor. The delivery item gains `cancellationRequested` (Out only). The staff queue item gains `cancellationRequested`; the staff detail gains `cancellationRequest {reason, note, at, actor, outcome, notes}`.
- **Privacy (D16).** Notes appear to staff only, never in customer views, logs, `toString()` or errors.

No new log statement, error code, message key or `ApiExceptionHandler` mapping.

## Ticket 46 account closure request

A signed-in Customer asks to close the account while existing Orders and refunds finish. New package `closure` (`AccountClosureController`, package-private `AccountClosureService`, `AccountClosureView`); it depends on `user`, `auth` and `order`, and nothing depends on it. Ticket 47 extends it.

- **Request.** `POST /api/user/me/closure` (`{"currentPassword"}`, 1 to 128 characters; matcher `USER_CLOSURE_COMMAND`, Bearer-only, body-limited before authentication). One transaction locks the `users` row first (the first lock of checkout, profile, address and cart commands), checks the exact Customer role (`403`), the state (`409 ACCOUNT_CLOSING` for a repeat, nothing counted), then `CurrentPasswordConfirmation.confirm` (`429`, a counted `400 CURRENT_PASSWORD_INVALID`), then `User.requestClosure(now)` with the time truncated to microseconds, and answers the view. `User.requestClosure` is the only writer of `account_state` and `users.closure_requested_at`.
- **Progress.** `GET /api/user/me/closure` (`USER_CLOSURE_READ`, Customer only) answers `{state, requestedAt, openItems}` from one `users` read plus `OpenOrderWork.count`. `requestedAt` is null while active and for a closing account set outside the request.
- **Open work.** `order/OpenOrderWork` counts the Customer's own Orders (never guest Orders) once each: fulfilment statuses, `DELIVERED` without an active COD collection, or an open refund request (`PENDING_REVIEW`, `APPROVED`), in one statement. The pure `isOpen` is its executable specification (`OpenOrderWorkTest`; the ITs prove the SQL agrees).
- **Not changed.** The profile, address, cart and account-checkout guards already refuse a non-`ACTIVE` account with `409 ACCOUNT_CLOSING`; reads, cancel, refund request, sign-in, refresh, recovery and guest routes ignore the state. No session is revoked and no Order, refund or cart row changes. The terminal `CLOSED` state, data removal and completion belong to Ticket 47.

No new error code or message key (`ACCOUNT_CLOSING`, `CURRENT_PASSWORD_INVALID`, `TOO_MANY_ATTEMPTS`, `ACCESS_DENIED` and `INVALID_REQUEST` exist). No log statement; the password is never logged.
## Ticket 51 report CSV export

`ReportController` gains `GET /api/staff/reports/summary/export` (`STAFF_REPORT_READS` is now an `OrRequestMatcher` of both GETs): it calls `reports.summary(reports.period(query))` once, `ReportCsv.render(summary, ReportCalendar.now())` builds the file in memory (BOM, CRLF, one header row and one data row, each cell checked against a fixed pattern, so a cell outside it is a JSON `500` and never a file), and only then the headers and bytes are written. No new query, table, cache or dependency (FastCSV is already pinned); `report` stays independent of `catalog`. `ApiExceptionHandler.error` and `ApiErrorController` now send `application/json` explicitly so an `Accept: text/csv` caller still gets the envelope.

## Ticket 50 dated reports

New package `bd.mediwish.report`: `ReportController` (`GET /api/staff/reports/summary`) -> `ReportService` -> `ReportRepository`, with `ReportCalendar` (Dhaka today), `ReportPeriod` (query rules and day bounds) and `ReportSummary` (response). It depends on `auth` only for `InvalidRequestException`, reads `orders`, `cod_collections` and `refunds` directly, calls no other feature and writes nothing. `ReportService.period` and `ReportService.summary` are the seam for later report consumers (CSV, dashboard).

## Ticket 47 account closure completion

`closure` gains `AccountClosureCompletion` (the one completion unit), `ClosureCompletionRules` (pure predicate), `ClosureOutcome`, `ClosureDataRemoval` (four constant `DELETE` statements), `ClosureSweep` (scheduled, servlet-only), `ClosureProperties` and `ClosureConfiguration`. `auth` gains the public `ClosedAccountCredentials` (`retire`, `hadStaffRole`), the single entry through which `closure` revokes sessions, ends recovery codes, clears the attempt counter and audits. Dependency direction: `closure` -> `auth`, `user`, `order`; nothing depends on `closure`.

- **Immediate completion.** `AccountClosureService.request` calls `completeLocked` in the same transaction when `OpenOrderWork.count` is `0`; the answer is `CLOSED` and the caller's session is revoked.
- **Deferred completion.** `ClosureSweep` (`app.closure.sweep-enabled`, `sweep-interval`, default `PT1M`, first pass at start-up) pages through every `CLOSURE_REQUESTED` account and calls `AccountClosureCompletion.complete` for each in its own transaction. `complete` locks the `users` row first and decides with the open count under that lock; a failure rolls back that account only, logs `closure.sweep.failed error=<exception class>` and is retried next pass. The scheduler pool is 3 threads; no sweep health signal exists.
- **After completion.** Sign-in, access tokens and refresh fail through the unusable password marker; support-assisted recovery and Admin role and profile routes answer not found for the account; staff order and delivery views, guest Order credentials and notifications by SMS to the Order snapshot are unchanged. Orders and their evidence are never touched.

## Ticket 48 work queues

Inside `bd.mediwish.order`: `WorkQueueController` (`GET /api/staff/work-queues`, no parameters) -> `WorkQueueService.read()` (one repeatable-read snapshot) -> `WorkQueueRepository` (the queue statement and the delivery-load statement), with `WorkQueueViews` (response), `WorkQueueProperties` (`app.work-queues.aging-boundaries`) and `WorkQueueConfiguration`. It lives in `order` because every queue predicate is a `StaffOrderRepository` constant (package-private since this ticket) that the repository embeds verbatim, so a dashboard count and the matching queue tab's total cannot diverge. The feature writes nothing, calls no other service and logs nothing.

## Ticket 49 Most Sold

The write side lives in `bd.mediwish.order` because it reads order tables through `RevisionSql`: `MostSoldJob` (a public, servlet-only `@Component`; `@Scheduled` poll -> `runIfDue(Instant)`), `MostSoldWindow` (pure date rules), `MostSoldProperties` and `MostSoldConfiguration` (`app.most-sold.*`). It is public so the integration tests in `catalog` can call `runIfDue`. The read side lives in `bd.mediwish.catalog` because it needs the package-private card builders and reads only `most_sold_products`, `most_sold_runs` and `products`: `MostSoldRanking` (the shared `TOP` statement and the run record), `PublicCatalogService.mostSoldProducts()` (cards for `GET /api/most-sold-products`) and `StaffMostSoldController` -> `StaffMostSoldService` (`GET /api/staff/most-sold`, with `MostSoldViews`). This adds a `order -> catalog` dependency (`CatalogVersion`, `DiscountCalendar.ZONE`), which already exists elsewhere, and no `catalog -> order` import, so there is no cycle. The job replaces the ranking in one transaction and calls `CatalogVersion.markChanged()` in it, so the cached public read changes with the commit. Durability comes from the persisted business date plus an idempotent replace, not from a job library (Ticket 26 D1); the scheduler pool is 3 so a Most Sold run cannot starve the monitor.

## Ticket 77 auth attempt limits

The three public account routes, which can run Argon2, are limited in memory, per instance, in fixed windows (`PT10M`). `auth.AttemptWindows` holds the window rules, extracted from the Ticket 30 lookup limiter; `auth.PublicAuthLimiter` owns one instance for the auth routes, and `order.GuestLookupLimiter` another for guest lookup and the password email. Guest checkout, which also runs Argon2, is limited separately (Ticket 78, below). No schema, route, error code or message was added.

| Route | Counted | Limit per window | Where the slot is taken |
| --- | --- | --- | --- |
| `POST /api/auth/login` | failed attempts | 5 per identifier and address, 50 per address | `AuthenticationService.signIn`, before any lookup; given back on success |
| `POST /api/auth/register` | every attempt | 20 per address | `AuthController`, before `UserService.register` |
| `POST /api/auth/account-recovery/complete` | every well-formed attempt | 20 per address | `AccountRecoveryController`, after the body checks |

A full limit is `429 TOO_MANY_ATTEMPTS` before any password hashing, the same for known and unknown identifiers. The address is `getRemoteAddr()` (IPv6 by `/64`), so a proxied deployment needs `SERVER_FORWARD_HEADERS_STRATEGY=native`, which the [hosted testing stack](hosted-testing.md) sets. Identifiers and addresses stay in memory and are never logged or stored. There is no account-wide lock.

## Ticket 78 guest placement limit

`POST /api/checkout/guest-orders` is public and a new placement runs Argon2 and inserts an Order, so `order.GuestPlacementLimiter` limits it in memory, per instance, in fixed windows (`PT1H`) over its own `auth.AttemptWindows`: 3 per order mobile number, 3 per browser (binding hash) and 10 per client address (IPv6 by `/64`). One call takes a slot in all three or in none. `CheckoutService.placeForGuest` calls it after the replay lookup and pricing and before password generation, so replays and refused carts take no slot, and on refusal looks the placement up once more. A refusal is `429 TOO_MANY_ATTEMPTS` with nothing hashed or written and no `Retry-After`. Account placement is unchanged. No schema, route, error code or message was added.

Proxy note: the address is `getRemoteAddr()`. A proxied deployment without `SERVER_FORWARD_HEADERS_STRATEGY=native` gives every guest the proxy address, so the whole store would stop at 10 guest Orders an hour; the [hosted testing stack](hosted-testing.md) sets it.
