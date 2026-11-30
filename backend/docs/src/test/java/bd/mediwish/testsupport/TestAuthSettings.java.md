# `TestAuthSettings.java`

Source: [`src/test/java/bd/mediwish/testsupport/TestAuthSettings.java`](../../../../../../../src/test/java/bd/mediwish/testsupport/TestAuthSettings.java)

## Purpose

Public synthetic auth settings for unit tests that build `AuthProperties`: `currentPassword()` (five wrong current-password attempts per hour, as `application.yaml` configures), `properties()` (15-minute access, 30-day refresh, Secure cookies) and `properties(secureCookies)`.

## Verification

Used by the auth and web unit tests.
