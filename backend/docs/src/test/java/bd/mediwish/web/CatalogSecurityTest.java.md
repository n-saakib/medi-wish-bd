# CatalogSecurityTest

Executes the production Spring Security filter chain with mocked current-user resolution and a probe HTTP controller. Covers all eight catalog routes for anonymous, Admin-only, Moderator-only, Customer-only and DeliveryPerson-only actors, using the current role before any body handling. Checks bearer challenge, bounded codes, correlation and no-store. Bearer commands need no CSRF token. Oversized Moderator pricing remains 403; allowed commands reject 17 KiB JSON before MVC. PUT preflight accepts the local frontend origin without authentication.


Ticket 15 extends the production filter-chain actor matrix to all five staff image routes. JSON image edits are body-limited only after authorization, multipart avoids the JSON limit, and public image GET/HEAD are allowed while POST/PUT/DELETE are denied both without and with valid CSRF cookies.

Ticket 17 exercises the production filter chain for each public catalog GET with no token and an invalid Bearer header, and checks that POST at those paths remains denied. The probe controller is synthetic; the catalog controller and database tests check payload and read-model behavior.

Ticket 18 (U1-13) adds `/api/discounted-products` to that loop and to the probe controller mappings: GET with and without an invalid Bearer header is 200 with no-store and correlation, POST is 403.

Verified 2026-10-12 on working changes over 7555e2d: focused Maven unit invocation passed 60 tests with no failures or skips, including ProductImageServiceTest. Evidence: .scratch/ticket15-implementation-20261012/t4-units.log. Full integration/browser acceptance remains separate.

Ticket 19 adds two cases: `PUBLIC_PRODUCT_SEARCH` matches only `POST /api/products/search` (not `GET`, `PUT`, `DELETE`, `PATCH`, `HEAD`, sub-paths or other Product paths) and is outside the protected, Bearer-command and credential matchers, while the existing public matchers keep their reads; and the production chain answers an anonymous, invalid-Bearer or Admin-Bearer search without CSRF, `Set-Cookie`, challenge or current-user lookup, rejects a 17 KiB JSON body with `400 INVALID_REQUEST`, and denies other methods. The probe controller gains the search path.

Ticket 21 (`importRoutesAuthorizeEveryActorBeforeReadingTheMultipartBody`) runs its own two-route array, not the shared `ROUTES` (whose routes all expect the JSON body limit): anonymous is 401 with the Bearer challenge, Customer and DeliveryPerson 403, Admin and Moderator reach the probe. A 17 KiB multipart body is admitted (no JSON limit), GET stays unauthenticated (401), a deeper path is refused with 403 by the CSRF filter (it is not a bearer command route) and a POST preflight from the local origin passes. The probe controller maps both import paths. Removing the `STAFF_CATALOG_IMPORT` authorization rule makes this test fail (checked 2026-12-01).

Ticket 22 appends `GET /api/staff/products/export?format=csv` as the last route of the actor matrix (appended so the pricing route keeps its index): Admin and Moderator pass the chain, anonymous is 401 and Customer/DeliveryPerson are 403. It guards the matcher only; the probe controller does not run the export. Verified 2026-11-30 on working changes over `00accb4`: `.\mvnw.cmd -o test`, with the ticket `pom.xml` and no dependency pins, passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips); focused catalog integration `CatalogRegressionIT,StaffCatalogIT` passed 8 tests with the export service in the application context before the review fixes.

Ticket 20 (`catalogVersionIsAnonymousOnExactlyItsOwnGetRoute`): `PUBLIC_CATALOG_VERSION` matches only `GET /api/catalog/version`; the production chain lets an anonymous GET through with no cookie, and denies other methods, a sibling path and a sub-path. The probe controller maps those three paths.
