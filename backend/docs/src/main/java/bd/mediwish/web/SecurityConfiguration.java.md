# `SecurityConfiguration.java`

Source: [SecurityConfiguration.java](../../../../../../../src/main/java/bd/mediwish/web/SecurityConfiguration.java)

Stateless servlet security boundary. Hosted cookies must be Secure, and hosted credentialed CORS must list explicit origins. Only exclusively local/test profiles allow insecure cookies and loopback fallback origins. Allowed CORS methods are GET, POST, PUT, DELETE, HEAD and OPTIONS; allowed headers are Authorization, Content-Type and X-XSRF-TOKEN.

The static RoleHierarchy bean declares ADMIN > MODERATOR > DELIVERY_PERSON > CUSTOMER. Spring Security 7.1.1 automatically supplies it to its authorization-manager factory. Staff and profile routes use their minimum role.

## Route matchers

| Matcher | Routes and use |
| --- | --- |
| `CREDENTIAL_ROUTES` | `POST /api/auth/register`, `POST /api/auth/login` and `POST /api/auth/account-recovery/complete` (Ticket 07): public, CSRF-exempt and body-limited. Percent-encoded spellings match as Spring MVC routes them. |
| `USER_PROFILE_READ`, `USER_PROFILE_COMMANDS` | `GET /api/user/me/profile`; `PUT /api/user/me/profile`. |
| `USER_ADDRESSES_READ`, `USER_ADDRESS_COMMANDS` | The caller's own address book (Ticket 12). |
| `ADMIN_USER_SEARCH`, `ADMIN_USER_DETAIL`, `ADMIN_ROLE_CHANGE` | `POST /api/admin/users/search`, `GET /api/admin/users/*` and `PUT /api/admin/users/*/roles`. |
| `ADMIN_ACCOUNT_RECOVERY`, `ADMIN_ACCOUNT_RECOVERY_CHECK` | `GET` and `POST /api/admin/users/*/account-recovery` (Ticket 07); the check matcher is the `POST` alone. |
| `ADMIN_PROFILE_SEARCH`, `ADMIN_PROFILE_DETAIL` | `POST /api/admin/users/profile-search` and `GET /api/admin/users/*/profile` (Ticket 13). The one-segment detail matcher cannot capture the profile route. |
| `STAFF_CATALOG_READS`, `STAFF_CATALOG_COMMANDS`, `STAFF_PRICING` | `GET` categories, products and products/*; `POST` categories/products and `PUT` categories/* and products/*; `PUT /api/staff/products/*/pricing`. The catalog `PUT` wildcard matches one segment, so it never captures pricing. |
| `STAFF_PRODUCT_IMAGE_READS`, `STAFF_PRODUCT_IMAGE_COMMANDS` | Staff image reads and commands (Ticket 15). Multipart uploads bypass the JSON limiter and are bounded globally at 3 MiB per file and 4 MiB per request. |
| `STAFF_DISCOUNT_READS`, `STAFF_DISCOUNT_COMMANDS` | `GET /api/staff/discounts`; `POST` at that collection, `PUT` at one id and `POST` at one id `/end` (Ticket 16). |
| `PUBLIC_PRODUCT_PRICE`, `PUBLIC_PRODUCT_IMAGES`, `PUBLIC_CATALOG_READS` | Anonymous GET reads (`/api/products/*/price`, public images, `/api/categories`, `/api/categories/*/products`, `/api/products/*`, since Ticket 18 `/api/discounted-products`, and since Ticket 49 `/api/most-sold-products`). They stay outside `PROTECTED_ROUTES`, so even an invalid Authorization header is ignored. |
| `PUBLIC_PRODUCT_SEARCH`, `PUBLIC_CART_QUOTE` | `POST /api/products/search` (Ticket 19) and `POST /api/cart/quote` (Ticket 23): anonymous JSON reads sent as `POST`, so they are CSRF-exempt, bounded to 16 KiB by the first body-limit filter and permitted; outside `PROTECTED_ROUTES`, so a Bearer header is ignored. Only `POST` matches; other methods fall to deny-by-default (GET/HEAD 401) or the CSRF filter (PUT/DELETE/PATCH 403). |
| `STAFF_CATALOG_IMPORT` | `POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports` (Ticket 21). Multipart, so outside both JSON body-limit filters; bounded by the global multipart limits. |
| `BEARER_COMMAND_ROUTES` | Admin search and role changes, Admin account-recovery checks, Admin profile search, the profile and address commands, catalog commands, pricing, image commands, discount commands and catalog imports. CSRF-exempt because a cross-site page cannot supply the in-memory Bearer header. The JSON commands among them are bounded to 16 KiB. |
| `PROTECTED_ROUTES` | Every route that needs a Bearer token: `GET /api/user/me`, `GET /api/staff/me`, the profile, address, Admin and staff routes. `BearerAccessTokenFilter` uses it. |

- **CSRF:** `CookieCsrfTokenRepository` with a script-readable `XSRF-TOKEN` cookie at `/api`, `SameSite=Lax`, Secure per the cookie setting, and the raw `X-XSRF-TOKEN` header handler. CSRF is ignored only for `CREDENTIAL_ROUTES`, `BEARER_COMMAND_ROUTES`, `PUBLIC_PRODUCT_SEARCH` and `PUBLIC_CART_QUOTE`; refresh, logout and every other unsafe request need the token.
- **Filters:** `BoundedCorsFilter` before `SecurityContextHolderFilter`; one `AuthRequestBodyLimitFilter` after it, bounding the credential (recovery completion included), public search and cart quote, Admin User search, role, Admin account-recovery check, profile and address commands at 16 KiB; `BearerAccessTokenFilter` after `LogoutFilter`; and a second `AuthRequestBodyLimitFilter` after `AuthorizationFilter` for catalog, pricing, image JSON, discount and Admin profile search commands, so a denied request keeps its 401/403 whatever its body size or syntax. All are constructed here, not registered as beans.
- **Authorization:** authorities are `ROLE_<role>` from `StaffAccessPolicy` through the bearer filter.

  | Request | Rule |
  | --- | --- |
  | ERROR dispatches, `GET`/`HEAD` liveness and readiness, public catalog/price/image reads, `POST /api/products/search`, `POST /api/cart/quote`, `POST /api/auth/register\|login\|refresh\|logout`, `POST /api/auth/account-recovery/complete`, `GET /api/auth/csrf` | permitted |
  | `GET /api/staff/me` | role `MODERATOR` or higher |
  | `GET /api/user/me` | role `CUSTOMER` or higher |
  | profile and address routes | explicitly `CUSTOMER`, `DELIVERY_PERSON`, `MODERATOR` or `ADMIN` (correct with or without the hierarchy) |
  | Admin User search, detail, role change, profile search, profile detail and account recovery | role `ADMIN` |
  | `STAFF_PRICING`, discount routes | role `ADMIN` |
  | catalog, staff image and catalog import routes | explicitly `ADMIN` or `MODERATOR` |
  | anything else | denied |

- **Errors:** missing authentication is `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer` (a public image path answers `ACCESS_DENIED` instead). Every authorization denial is `403 ACCESS_DENIED`; an unsafe request without a valid CSRF token is rejected by the CSRF filter with `403`.

`RequestCorrelationFilter` adds correlation and `no-store` headers before this chain. The whole configuration is servlet-conditional, so offline first-Admin provisioning has no web-security beans.

## Verification

`SecurityConfigurationTest` covers the Secure-cookie profile rule, credentialed CORS limits and methods, the local origin fallback, wildcard rejection, the `XSRF-TOKEN` cookie attributes, the role hierarchy, exact wildcard separation and Bearer-command membership. `BoundedCorsFilterTest`, `AuthRequestBodyLimitFilterTest`, `ProfileBodyLimitTest` and `BearerAccessTokenFilterTest` cover the installed filters. `CatalogSecurityTest`, `DiscountSecurityTest` and `AdminProfileSecurityTest` run the production chain over their routes for each role, including authorization-before-body-limit order. `SessionIT`, `HealthIT`, `ProfileIT`, `RoleAuthorizationIT`, `StaffRoleIT` and `UserProfilePermissionIT` cover CSRF, route rules, role denials and error statuses over real HTTP and PostgreSQL.

Ticket 22 adds `Content-Disposition` as the only CORS exposed header, so the cross-origin site can read the catalog export file name. The existing `GET /api/staff/products/*` staff catalog read matcher already covers `GET /api/staff/products/export`; no matcher was added.

## Ticket 19 public search

`PUBLIC_PRODUCT_SEARCH` matches only `POST /api/products/search`. It is `permitAll`, ignored by CSRF (anonymous, no session; the body carries no credential), and bounded to 16 KiB JSON by the first `AuthRequestBodyLimitFilter`, which runs before authorization because the route is public. It is deliberately not in `PROTECTED_ROUTES` or `BEARER_COMMAND_ROUTES`, so `BearerAccessTokenFilter` never runs and anonymous, signed-in and invalid-Bearer requests get the same answer. `GET /api/products/search` still matches `PUBLIC_CATALOG_READS` and returns `404`. No rate limit exists (P17). `CatalogSecurityTest` covers the matcher, the chain and the body bound; `PublicSearchIT` covers it over HTTP.

## Ticket 20 catalog version

`PUBLIC_CATALOG_VERSION` matches only `GET /api/catalog/version` and sits on the same `permitAll` line as `PUBLIC_CATALOG_READS`, as a separate matcher so the always-fresh route stays apart from the cached reads. Other methods and sub-paths stay denied (anonymous `401`, unsafe methods `403` from CSRF). `CatalogSecurityTest` covers it.

## Ticket 23 guest cart quote

`PUBLIC_CART_QUOTE` matches only `POST /api/cart/quote`. Like search it is `permitAll`, ignored by CSRF (anonymous, stateless, no session; the body carries no credential) and bounded to 16 KiB JSON by the first `AuthRequestBodyLimitFilter`, which runs before authorization because the route is public. It is not in `PROTECTED_ROUTES` or `BEARER_COMMAND_ROUTES`, so `BearerAccessTokenFilter` never runs and anonymous, signed-in, revoked and invalid-Bearer callers get the same answer. Only `POST` is opened: `GET`/`HEAD` fall to deny-by-default (`401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer`) and `PUT`/`DELETE`/`PATCH` meet the CSRF filter first (`403 ACCESS_DENIED`, no challenge); no `405` is opened. No rate limit. `CatalogSecurityTest` covers the matcher and the chain; `PublicCartQuoteIT` IT-9 covers it over HTTP.

## Ticket 24 account cart

`USER_CART_READ` matches `GET /api/user/me/cart`; `USER_CART_COMMANDS` matches `PUT`/`DELETE /api/user/me/cart/lines/*`, `POST /api/user/me/cart/merges` and `PUT /api/user/me/cart/seen-prices`. Both are in `PROTECTED_ROUTES` (Bearer access token required, session and role rechecked on every request); the commands are also in `BEARER_COMMAND_ROUTES` (CSRF-exempt: a cross-site page cannot send the in-memory token) and in the first `AuthRequestBodyLimitFilter` list (16 KiB JSON, like the address commands). Authorization: `hasAnyRole(CUSTOMER, ADMIN, MODERATOR, DELIVERY_PERSON)`, so every signed-in role has its own cart. No other method or path under `/api/user/me/cart` is opened; they keep the deny-by-default answers observed on 2026-12-05: unlisted `GET` paths `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer` (not a protected route, so the request stays anonymous even with a valid token), unlisted unsafe methods `403 ACCESS_DENIED` from the CSRF filter. `AccountCartSecurityTest` covers the matchers and the chain; `AccountCartIT` IT-9 and IT-10 cover them over HTTP.

## Ticket 25 checkout

- `USER_ORDER_COMMANDS` matches `POST /api/user/me/orders`. It is in `PROTECTED_ROUTES`, `BEARER_COMMAND_ROUTES` (CSRF-exempt) and the first 16 KiB body limit, with `hasAnyRole(CUSTOMER, ADMIN, MODERATOR, DELIVERY_PERSON)` (S6).
- `CHECKOUT_FEE` matches `GET /api/checkout/delivery-fee`: `permitAll`, no body.
- `GUEST_CHECKOUT_COMMANDS` matches `POST /api/checkout/guest-binding` and `POST /api/checkout/guest-orders`: `permitAll` but **not** CSRF-ignored, so they need the `XSRF-TOKEN` cookie and `X-XSRF-TOKEN` header; bounded by the first body limit, so an oversized body is `400` before anything else. They are not protected routes, so a Bearer header is ignored there.

Other methods and paths keep the deny-by-default answers. `CheckoutSecurityTest` covers the matchers and the chain; `CheckoutSecurityIT` covers them over HTTP.

## Ticket 26 notification status

`STAFF_ORDER_NOTIFICATION_STATUS` matches only `POST /api/staff/orders/notification-status` (POST keeps the Tracking Number out of the URL). It is in `PROTECTED_ROUTES` (Bearer, session and role rechecked), `BEARER_COMMAND_ROUTES` (CSRF-exempt) and the first 16 KiB body limit, so an oversized body is `400` before authentication, like `ADMIN_USER_SEARCH`. Authorization is `hasRole(MODERATOR)`; the role hierarchy admits Admin, while Customer and Delivery Person get `403`. Other methods keep the deny-by-default answers (`GET` `401`, unsafe methods `403` from CSRF). `NotificationStatusSecurityTest` covers the matcher and the chain; `OrderNotificationSecurityIT` covers it over HTTP.

## Ticket 33 Order history

`USER_ORDER_READS` matches `GET /api/user/me/orders` and `GET /api/user/me/orders/{orderId}`. It is in `PROTECTED_ROUTES` (Bearer access token; session and current role rechecked on every request, so a revoked session or a role change answers `401`) with `hasAnyRole(CUSTOMER, ADMIN, MODERATOR, DELIVERY_PERSON)` (S6: every role reads its own account Orders). It is not in `BEARER_COMMAND_ROUTES` or a body limit: these are reads without a body. The detail segment is a `{orderId}` capture rather than `*`, because `*` also matches an empty segment and would have authenticated `GET /api/user/me/orders/`; with the capture that path stays outside the matcher. Observed deny-by-default answers for a signed-in Customer (V3, `OrderHistorySecurityTest`, 2026-12-07): `GET …/orders/`, `GET …/orders/{id}/x` and `HEAD` on either route `401 AUTHENTICATION_REQUIRED` (not a protected route, so the request stays anonymous); `PUT`/`DELETE` on either route `403 ACCESS_DENIED` (CSRF); `..`, `%2E%2E`, `%2F` and `%00` in the id `400` from the firewall. `OrderHistoryAccessIT` covers the routes over HTTP.

## Ticket 30 guest Order tracking

`GUEST_ORDER_ROUTES` (`POST /api/guest-orders/lookup`, `GET` and `DELETE /api/guest-orders/current`) are `permitAll`: access is the guest password and then the `MW_GUEST_ORDER` cookie, checked by the service, never a Bearer token (they are not in `PROTECTED_ROUTES`). They are not CSRF-exempt, so the lookup and `DELETE` need the `XSRF-TOKEN` cookie and `X-XSRF-TOKEN` header; the `GET` read does not. `GUEST_ORDER_LOOKUP` is in the first 16 KiB body limit. Other methods and paths keep deny-by-default. Covered by `GuestOrderSecurityTest` and `GuestOrderAccessIT`.

## Ticket 34 staff Order review

`STAFF_ORDER_READS` matches `GET /api/staff/orders` and `GET /api/staff/orders/{orderId}`; `STAFF_ORDER_CONFIRM` matches `POST /api/staff/orders/{orderId}/confirm`. Both are in `PROTECTED_ROUTES` (Bearer; session and current role rechecked on every request, so a Moderator demoted through the Admin role change answers `401` on the next call) with `hasRole(MODERATOR)` (the hierarchy admits Admin; Customer and Delivery Person get `403`). The confirm is a Bearer command: it is in `BEARER_COMMAND_ROUTES` (CSRF-exempt) and in the post-authorization 16 KiB body limit, so an oversized body from a Customer is `403` and from a Moderator `400`. The `{orderId}` capture keeps empty and trailing-slash segments out of the matchers. `GET /api/staff/orders/notification-status` now matches the detail route and passes authorization; the handler answers `404` (Ticket 34 D2). Observed deny-by-default answers with a staff token (V1, `StaffOrderSecurityTest`, 2026-12-08): `GET /api/staff/orders/`, `GET …/{id}/`, `GET …/{id}/confirm` and `HEAD` `401`; `POST …/{id}/confirm/` and other unsafe methods `403` (CSRF); `..`, `%2E%2E`, `%2F` and `%00` `400` from the firewall. `StaffOrderAccessIT` covers the routes over HTTP.

## Ticket 44 staff guest-Order search

`STAFF_GUEST_ORDER_SEARCH` matches only `POST /api/staff/guest-orders/search`. It is in `PROTECTED_ROUTES` (Bearer; session and current role rechecked, so a demoted Moderator answers `401`), `BEARER_COMMAND_ROUTES` (CSRF-exempt), the after-authorization 16 KiB body limit (a refused actor gets `401`/`403` before the body is read) and `hasRole(MODERATOR)` (Admin through the hierarchy). `GET`, `PUT` and a trailing-slash path stay outside the matcher: deny-by-default.

## Ticket 45 guest password regeneration

`STAFF_GUEST_PASSWORD` matches only `POST /api/staff/orders/{orderId}/guest-password`. It is its own matcher, not part of the reads or the confirm matcher. It is in `PROTECTED_ROUTES` (Bearer; a demoted Moderator answers `401`), `BEARER_COMMAND_ROUTES` (CSRF-exempt), the after-authorization 16 KiB body limit and `hasRole(MODERATOR)` (Admin through the hierarchy); Customer and Delivery Person get `403`, anonymous `401`. `GET` and other shapes stay deny-by-default. Covered by `GuestPasswordSecurityTest` and `StaffOrderSecurityTest`.

## Ticket 32 guest password email and store settings

`CHECKOUT_OPTIONS` (`GET /api/checkout/options`) is public beside `CHECKOUT_FEE`. `GUEST_CHECKOUT_COMMANDS` adds `POST /api/checkout/guest-orders/password-email`, so it is anonymous, CSRF-protected and under the pre-authorization 16 KiB body limit. `ADMIN_STORE_SETTINGS_READ` (`GET`) and `ADMIN_STORE_SETTINGS_COMMAND` (`PUT`) on `/api/admin/settings/guest-password-email` are in `PROTECTED_ROUTES` and `hasRole(ADMIN)` (Moderator, Customer, Delivery Person `403`; anonymous `401`); only the PUT is in `BEARER_COMMAND_ROUTES` (CSRF-exempt) and the after-authorization body limit. Covered by `StoreSettingsSecurityTest` and `CheckoutSecurityTest`.

## Ticket 53 diagnostics

`OPERATIONS_DIAGNOSTICS` matches only `GET /actuator/health`, `GET /actuator/metrics` and `GET /actuator/metrics/{name}`. It is in `PROTECTED_ROUTES` (Bearer tokens are read there) and `hasAnyRole(ADMIN, MODERATOR)`; Customer and Delivery Person get `403`, anonymous `401`. Other methods on these paths, the health sub-paths and every other `/actuator` path stay deny-by-default (`401` without a token). The public `/actuator/health/liveness` and `/actuator/health/readiness` rules are unchanged and show status only. Covered by `OperationsSecurityTest` and `DiagnosticsAccessIT`.

Ticket 37 adds `STAFF_ORDER_REVIEW` (POST approve and reject): a Bearer command route (CSRF-exempt), protected, body limit after authorization, and `hasRole("MODERATOR")` (Admin through the role hierarchy).

Ticket 40:

- `STAFF_ORDER_DISPATCH` (POST ready and assignment) and `STAFF_DELIVERY_PEOPLE` (GET) are `hasRole("MODERATOR")` (Moderator and Admin).
- `DELIVERY_ORDER_READS` (GET `/api/delivery/orders`) and `DELIVERY_ORDER_PICKUP` (POST `/api/delivery/orders/{orderId}/pickup`) are `hasRole("DELIVERY_PERSON")`, so Moderator and Admin pass through the hierarchy (TEST-32); the service shows them nothing because they are not eligible.
- All four are in `PROTECTED_ROUTES`; the three commands are Bearer commands (no CSRF) and in the post-authorization body-limit list.

Ticket 41: `STAFF_ORDER_DISPATCH` also matches `POST /api/staff/orders/{orderId}/retry`, `…/returned` and `…/failed` (Moderator and Admin); the new `DELIVERY_ORDER_OUTCOMES` matcher (`POST /api/delivery/orders/{orderId}/delivered` and `…/failed`) is protected, Bearer-only JSON, body-limited and open to DeliveryPerson, Moderator and Admin as the pickup route (the service answers `404` to non-assignees).

## Ticket 52 customer messages

- `STAFF_ORDER_CUSTOMER_MESSAGES` (GET `/api/staff/orders/{orderId}/customer-messages`) and `STAFF_ORDER_MESSAGE_FOLLOW_UP` (POST `…/customer-messages/follow-up`) are `hasRole("MODERATOR")` (Moderator and Admin); Customer and DeliveryPerson get `403`, anonymous `401`.
- Both are in `PROTECTED_ROUTES`; the POST is a Bearer command (in `BEARER_COMMAND_ROUTES`, no CSRF) and in the post-authorization body-limit list, so an anonymous oversized post is `401`, not `400`.
- Any other method, a trailing slash, and every `…/resend`, `…/retry` or `…/replay` path stays deny-by-default.

Ticket 42: the new `STAFF_ORDER_COLLECTION` matcher (`POST /api/staff/orders/{orderId}/collection` and `…/collection/void`) is protected, a Bearer command without CSRF, body-limited after authorization and `hasRole("MODERATOR")` (Moderator and Admin; a DeliveryPerson is `403`, AC4). Other methods and a trailing slash stay outside every matcher.
Ticket 38:

- `ADMIN_STORE_SETTINGS_READ` and `_COMMAND` match both settings paths (guest password email and `cancellation-cutoff`), so the cutoff is Admin only, Bearer, CSRF-exempt, with the body limit after authorization.
- `USER_ORDER_CANCEL` (`POST /api/user/me/orders/{id}/cancel`): any signed-in role (Customer, Admin, Moderator, Delivery person; ownership is checked in the service), Bearer command, protected, body limit before authorization.
- `GUEST_ORDER_CANCEL` (`POST /api/guest-orders/current/cancel`) joins `GUEST_ORDER_ROUTES` (public, CSRF required) and the pre-authorization body limit.
- `STAFF_ORDER_CANCEL` (`POST /api/staff/orders/{id}/cancel`): Moderator and Admin, Bearer command, protected, body limit after authorization.

Ticket 39: `STAFF_ORDER_REVISE` (`POST /api/staff/orders/{orderId}/revise`) is added to `BEARER_COMMAND_ROUTES`, `PROTECTED_ROUTES`, the post-authorization request body limit and the Moderator and Admin matcher. Covered by `StaffOrderSecurityTest` and `OrderRevisionSecurityIT`.

Ticket 35: `USER_ORDER_REFUND` (POST `/api/user/me/orders/{orderId}/refund-request`, any signed-in role) and `STAFF_ORDER_REFUND` (POST `/api/staff/orders/{orderId}/refund/review`, `hasRole("MODERATOR")`) are protected Bearer commands without CSRF; the account route is body-limited before authorization and the staff route after it. `GUEST_ORDER_REFUND` (POST `/api/guest-orders/current/refund-request`) joins `GUEST_ORDER_ROUTES`: public, CSRF required, body-limited before authorization, never reads a Bearer token. Other methods and a trailing slash stay deny-by-default.

Ticket 36: `STAFF_ORDER_REFUND` matches both `POST .../refund/review` and `POST .../refund/record`, so the record route is a Bearer command of Moderator and Admin with the post-authorization body limit, like the review. Other methods, trailing slashes and encoded forms stay denied by default.

Ticket 43: `STAFF_ORDER_CANCELLATION_REQUEST` (POST `/api/staff/orders/{orderId}/cancellation-request`) and `STAFF_ORDER_CANCELLATION_NOTE` (POST `.../cancellation-request/notes`) are protected Bearer commands without CSRF, body-limited after authorization, and `hasRole("MODERATOR")` beside `STAFF_ORDER_CANCEL`. Both sit in `BEARER_COMMAND_ROUTES`, `PROTECTED_ROUTES` and the `AuthRequestBodyLimitFilter` list. Other methods and a trailing slash stay deny-by-default. Covered by `StaffOrderSecurityTest` and `CancellationRequestSecurityIT`.

Ticket 46: `USER_CLOSURE_READ` (GET `/api/user/me/closure`) and `USER_CLOSURE_COMMAND` (POST) are protected routes for the four signed-in roles (the service enforces the exact Customer role, `403 ACCESS_DENIED` otherwise); the command is a Bearer command without CSRF and is body-limited before authentication, so an oversized JSON body is `400` even without a token. Other methods, trailing slashes and encoded forms stay deny-by-default. Covered by `AccountClosureSecurityTest` and `AccountClosureSecurityIT`.
Ticket 50 and 51: `STAFF_REPORT_READS` is an `OrRequestMatcher` of `GET /api/staff/reports/summary` and `GET /api/staff/reports/summary/export` (the CSV file). It is in `PROTECTED_ROUTES` and not in `BEARER_COMMAND_ROUTES`, with `hasRole("MODERATOR")` (Admin through the hierarchy). Other methods are `403` without a CSRF token and `401` with one; other paths stay deny-by-default. Other methods (HEAD included) and `/summary/export/` or `/summary/export/x` are not matched. Covered by `ReportSecurityTest` and `ReportSecurityIT`.

Ticket 48: `STAFF_WORK_QUEUE_READS` matches only `GET /api/staff/work-queues`. It is in `PROTECTED_ROUTES` (not in `BEARER_COMMAND_ROUTES`) with `hasRole("MODERATOR")` next to `STAFF_REPORT_READS` (Admin through the hierarchy). POST, PUT, PATCH and DELETE are `403` without a CSRF token and `401` with one; a GET on `/api/staff/work-queues/` or `/api/staff/work-queues/x` stays deny-by-default (`401`) even for an Admin. The controller refuses any query string only after authorization. Covered by `WorkQueueSecurityTest` and `WorkQueueSecurityIT`.

Ticket 49: `STAFF_MOST_SOLD_READS` matches only `GET /api/staff/most-sold`. It is in `PROTECTED_ROUTES` (not in `BEARER_COMMAND_ROUTES`) with `hasRole("MODERATOR")` next to `STAFF_WORK_QUEUE_READS` (Admin through the hierarchy): no token is `401`, a Customer or DeliveryPerson `403`. Other methods are `403` without a CSRF token and `401` with one, and a trailing slash or extra segment stays `401` (deny by default). The public `GET /api/most-sold-products` is in `PUBLIC_CATALOG_READS` (GET only; an invalid Bearer header is ignored). `MostSoldSecurityTest` pins both through the production filter chain.
