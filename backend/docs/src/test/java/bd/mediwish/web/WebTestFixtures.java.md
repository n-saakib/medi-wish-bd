# `WebTestFixtures.java`

Source: [`src/test/java/bd/mediwish/web/WebTestFixtures.java`](../../../../../../../src/test/java/bd/mediwish/web/WebTestFixtures.java)

## Purpose

Production web components over synthetic settings, for web unit tests: `ApiErrors` over the real `messages.properties`, `SecurityConfiguration` for a secure-cookie flag and a comma-separated profile list (empty means no active profile), with `TestAuthSettings.properties(secureCookies)` supplying `AuthProperties`.

## Verification

Used by the web unit tests.

Verified 2026-09-27 on the working tree over `bef3b76`: `./mvnw.cmd -o test` passed all 238 unit tests.


The public `catalogMvc(controllers)` helper creates standalone MockMvc with production bounded advice, correlation/no-store filtering and the authentication-principal argument resolver. Catalog HTTP units use this boundary without a database or security-chain duplication.

Ticket 05 synthetic auth construction includes a distinct 32-byte recovery HMAC configuration through TestAuthSettings.recovery(); no production secret or global environment is used.

## Ticket 65

`apiErrors()` builds `ApiErrors` with the default language `en` (and a UTF-8 message source with the system-locale fallback off), so web unit tests that read English keep passing. `apiErrors(Locale)` builds one with another default language, `bn` or `en`, for tests that need the Bangla default.
