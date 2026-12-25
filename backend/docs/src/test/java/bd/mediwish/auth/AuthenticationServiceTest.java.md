# `AuthenticationServiceTest.java`

Source: [`src/test/java/bd/mediwish/auth/AuthenticationServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/AuthenticationServiceTest.java)

## Purpose

Unit coverage, with mocked repositories, encoder, session service, access-token codec, `TestAuthSettings` and a fixed clock, for:

- **Sign-in:** the one User an identifier names signs in with a 30-day session and receives its profile, and an `ADMIN` gets the same full session and access lifetime as a `CUSTOMER`; the reported access lifetime never outlives the session. A wrong password fails without a session. An unknown identifier, an identifier naming two Users across fields, a blank identifier (which never calls the email lookup) and a User with an unusable stored verifier all fail generically after exactly one password comparison, against the dummy verifier.
- **Dummy verifier:** with the production encoder, the dummy is generated at startup as a usable Argon2id verifier with the production parameters.
- **Refresh:** an access token is issued for the rotated session; when the User can no longer sign in (blank or unusable verifier), the rotated session is revoked with `USER_UNAVAILABLE` and authentication is required.
- **Logout:** every presented cookie is passed to `SessionService.revokeByRefreshTokens` with `LOGOUT`.

- **Attempt limit (Ticket 77):** with a real `PublicAuthLimiter` of one slot per identifier and address: a refused sign-in reads and hashes nothing, even with the right password; a success gives the slot back; a wrong password, an unknown or unusable account, a comparison that throws and a verifier changed before the session keep it; a database failure before the comparison or after a right password gives it back.

Tests use synthetic users and never print passwords, verifiers or refresh values.
