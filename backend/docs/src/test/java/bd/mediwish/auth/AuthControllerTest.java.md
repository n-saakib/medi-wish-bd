# `AuthControllerTest.java`

Source: [`src/test/java/bd/mediwish/auth/AuthControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/AuthControllerTest.java)

## Purpose

Tests the `/api/auth` controller at its public HTTP seam using Mockito-backed services, standalone MockMvc and request correlation. `AuthProperties` comes from `TestAuthSettings.properties()`.

## Verification

The tests cover the Ticket 02 registration projection and the bounded `INVALID_REQUEST` response for a whitespace-only registration password. Login refuses blank, missing, and over-long identifiers or passwords (caps 320/128, wider than registration's 30) before authentication, and passes the longest allowed values to the service. Other cases cover safe login JSON with exactly `accessToken`, `tokenType`, `expiresIn` and `user` (strict JSON match), Bearer metadata, the bounded separate-origin CSRF bootstrap projection, no-store headers, server-generated UUID request correlation, refresh-cookie flags and path, and a refresh response whose cookie `Max-Age` equals only the remaining session-family lifetime. Bounded invalid-login errors, generic authentication failures, missing refresh credentials and logout cookie clearing, with and without a cookie, are covered. The logout mapping passes every distinct, bounded nonblank `MW_REFRESH` value and ignores empty or oversized duplicates. These tests do not claim PostgreSQL revocation or CSRF filter integration.

Ticket 77: registration and login pass the request's remote address to the attempt limits, a refused registration never reaches `UserService`, and malformed login fields take no sign-in slot.
