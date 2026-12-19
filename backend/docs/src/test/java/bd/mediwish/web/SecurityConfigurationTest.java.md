# `SecurityConfigurationTest.java`

Source: [SecurityConfigurationTest.java](../../../../../../../src/test/java/bd/mediwish/web/SecurityConfigurationTest.java)

## Purpose

Unit tests for `SecurityConfiguration`, built through `WebTestFixtures` without starting the application or PostgreSQL.

## Verification

Insecure auth cookies fail startup unless every active profile is `local` or `test` (no profile, `production`, `staging` and mixed lists fail); Secure cookies are accepted under any profile. CORS is credentialed and limited to the configured origins, methods `GET`, `POST`, `PUT`, `DELETE`, `HEAD`, `OPTIONS` and headers `Authorization`, `Content-Type`, `X-XSRF-TOKEN`; only a local profile falls back to the loopback frontend origins, and a wildcard origin fails. With Secure cookies and no active profile, the `XSRF-TOKEN` cookie is Secure, not HttpOnly, scoped to `/api` and `SameSite=Lax`.

Every profile read and command must also match PROTECTED_ROUTES so Bearer authentication runs.
Focused settings/security tests: insecure cookies only for exclusively local/test profiles, hosted explicit credentialed CORS including PUT, allowed headers, no wildcard, local fallback and CSRF cookie attributes. The hierarchy gives ADMIN every lower role and a Customer only itself. The removed mobile-change, email-verification, password-reset and MFA routes match no protected, Bearer-command or credential matcher. Administrative search/role commands share Bearer protection and body-limit matchers; refresh stays outside that exemption.

The catalog PUT wildcard matches exactly one segment and never captures pricing; pricing and catalog commands belong to the protected Bearer command matchers. CatalogSecurityTest executes the production security chain for actor admission and body-limit ordering.

Ticket 16 pins protected read/command membership, Bearer command exemptions, exact end wildcard matching, and the anonymous product-price matcher outside PROTECTED_ROUTES.
Ticket 12 verifies collection reads and collection/item commands are Bearer-protected, only commands are CSRF-exempt, and item wildcards consume exactly one path segment.



Ticket 17 pins exact GET-only public catalog matcher coverage, separation from the price, staff and deeper paths, and exclusion from Bearer-protected routes.

Ticket 18 (U1-12) adds `GET /api/discounted-products` as the fourth public catalog read, and pins that POST and the deeper `/api/discounted-products/extra` do not match.

Ticket 21 (`catalogImportMatchersAreProtectedAndExact`): both catalog import POST routes match `STAFF_CATALOG_IMPORT`, `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES`; GET on them and `POST /api/staff/catalog-imports/x` or `/x/y` match neither.

Ticket 49 extends the public catalog matcher case (now `...TheirFiveGetRoutes...`): `GET /api/most-sold-products` matches `PUBLIC_CATALOG_READS` and never requires Bearer, while `/api/most-sold-products/extra` does not match.

Ticket 22 asserts that the CORS configuration exposes exactly `Content-Disposition`. Verified 2026-11-30 on working changes over `00accb4`: `.\mvnw.cmd -o test`, with the ticket `pom.xml` and no dependency pins, passed all 1,100 unit tests (61 for Ticket 22; 0 failures, errors or skips); focused catalog integration `CatalogRegressionIT,StaffCatalogIT` passed 8 tests with the export service in the application context before the review fixes.
