# ProfileControllerTest.java

Source: [ProfileControllerTest.java](../../../../../../../src/test/java/bd/mediwish/web/ProfileControllerTest.java)

## Boundary and cases

Standalone Spring MVC uses the real profile controller, Jackson converters, principal resolver, bounded error advice and correlation filter. Repository-backed services are mocked at this HTTP seam; PostgreSQL tests cover transactions separately.

Tests check exact edit keys and caller identity; each missing key and unknown fields, null version, numeric/boolean text, fractional/string/boolean/overflow versions and invalid dates; a required string mobile; `no-store`, request ID and a bounded error on every refusal, including a `text/plain` body (profile-only `400` mapping). `RouteSecurityTest` covers the removed mobile-change routes.

The body has exactly the five keys `fullName`, `email`, `mobile`, `dateOfBirth` and `version` plus an optional `currentPassword`: a string is passed through unchanged (whitespace preserved, up to 128 characters); null, non-string or 129-character values, and unknown keys such as `pendingMobile` and `mobileVerified`, are `INVALID_REQUEST` before the service. The existing identity, version, date and unknown-field assertions remain.

The adapter assertions bind both the authenticated owner and current session to profile updates.
