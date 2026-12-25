# `AuthenticationService.java`

Source: [`src/main/java/bd/mediwish/auth/AuthenticationService.java`](../../../../../../../src/main/java/bd/mediwish/auth/AuthenticationService.java)

## Purpose

Package-private application service for password sign-in, refresh and logout, and the one place session responses are issued. `AuthController` is its only caller.

## Operations

| Member | Behavior |
| --- | --- |
| `signIn(identifier, password, client)` | First takes a sign-in slot (Ticket 77, below). Then normalizes the identifier with `UserIdentifierNormalizer` and collects candidates by exact username, exact mobile (`findByMobile`) and case-insensitive email. Email is unique, so it adds at most one candidate, and it is looked up only when the normalized email is present, because Spring Data would turn a `null` argument into `email IS NULL`. Exactly one distinct candidate with a `PasswordVerifierPolicy`-usable verifier is matched against the password; no candidate, several candidates or an unusable verifier is matched against the dummy verifier instead, so every failure costs one Argon2 comparison. Any failure throws `AuthenticationFailedException`. Success passes the User id and the hash captured before verification to `SessionService.create`, whose shared lock rejects a changed verifier and reloads the current role; sign-in issues from that locked User. Every session gets the refresh lifetime. |
| `refresh(refreshToken)` | Rotates through `SessionService.rotate`, then reloads the User. A missing User or unusable verifier revokes the rotated session with `RevocationReason.USER_UNAVAILABLE` and throws `AuthenticationRequiredException`. |
| `logout(refreshTokens)` | Revokes the session of each supplied value with `RevocationReason.LOGOUT` through `SessionService.revokeByRefreshTokens`, in one transaction. A failure rolls back every revocation; an empty list is a no-op. |
| `issue(user, session)` (private) | Issues an access token for the session. `expiresIn` is the access-token lifetime or the time left in the session, whichever is shorter. |

`AuthenticatedSession` carries the access token, `expiresIn`, the raw refresh value, the session's absolute expiry and a `UserProfile`. The raw refresh value and expiry go only to `RefreshCookieAdapter`; the controller exposes the rest.

## Boundaries

- The dummy verifier is generated once in the constructor by encoding a random UUID with the production `PasswordEncoder`; there is no configuration property for it.
- `signIn` is deliberately not transactional, so Argon2 hashing never holds a pooled connection; `SessionService.create` owns its own transaction. The verifier is captured before `matches`, so a concurrent verifier change fails sign-in instead of accepting a stale proof.
- Refresh preserves the session's absolute expiry. A role change revokes the old session family.
- Ticket 77: before any lookup, `signIn` takes a slot from [`PublicAuthLimiter`](PublicAuthLimiter.java.md) for `UserIdentifierNormalizer.signInKey(identifier)` and the client address, so a refusal costs no query or Argon2 and is the same for known and unknown identifiers. The slot stays counted when the credential fails (wrong password, unknown identifier, or a verifier changed before the session was created) or when the password comparison does not finish. It is given back on success and on any other failure: one before the comparison, or one after a right password.
- The service logs nothing and never returns which identifier field matched or why sign-in failed.

## Verification

`AuthenticationServiceTest` covers unique-candidate sign-in, capped `expiresIn`, wrong password, unknown and ambiguous identifiers, a blank identifier that never looks up an email, unusable verifiers, the startup dummy verifier, refresh revocation for unavailable Users, logout delegation, and which attempts keep their sign-in slot. `SignInIT`, `PublicAuthLimitIT`, `SessionIT` and `StaffRoleMigrationIT` cover the flows over PostgreSQL.
