# `UserProfilePermissionIT.java`

Source: [`src/test/java/bd/mediwish/auth/UserProfilePermissionIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/UserProfilePermissionIT.java)

## Purpose

Ticket 11 permissions are exercised over real HTTP through the application security chain on the guarded PostgreSQL schema shared by `AuthApi.Shared`.

- GET and PUT `/api/user/me/profile` reject missing, malformed and logged-out Bearer tokens with `401 AUTHENTICATION_REQUIRED`, leaving complete User and role rows unchanged for the caller and a separate seeded owner.
- Each sole Customer, Delivery Person, Admin and Moderator, signed in by password, can read and edit only their own profile, including a password-confirmed mobile change. Fixtures remove Customer before granting the staff role and assert exactly one persisted role. Every successful request preserves the separate owner's complete rows; row digests keep personal data out of diagnostics.

`AuthApi` checks the bounded error response and omission of tracked contacts, profile values and credentials from response bodies, headers and captured logs; `TestApplication` checks request correlation and `Cache-Control: no-store`. All write payloads are valid so a validation failure cannot stand in for an authorization denial.

## Verification

Run from `backend/` with JDK 25 and the guarded PostgreSQL 18 test settings: `.\mvnw.cmd -o "-Dit.test=UserProfilePermissionIT" verify`.
