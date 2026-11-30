# `CurrentUserAuthentication.java`

Source: [`src/main/java/bd/mediwish/auth/CurrentUserAuthentication.java`](../../../../../../../src/main/java/bd/mediwish/auth/CurrentUserAuthentication.java)

## Purpose

Public auth service that resolves an access token to the current User and the authorities the request is granted. `BearerAccessTokenFilter` is its only production caller.

## Behavior

`authenticate(accessToken)`:

1. verifies the token through `AccessTokenCodec`;
2. locks the current User FOR SHARE and accepts it only when its stored verifier passes `PasswordVerifierPolicy`;
3. requires the token's session to be active, unexpired and bound to that User (`SessionService.requireActive`);
4. grants `StaffAccessPolicy.authorities(role)` for the one role read now;
5. returns `CurrentUser(userId, sessionId, profile, roles, authorities)`.

`authenticate` owns one transaction. The User share lock is acquired before the session and role reads and released when authentication returns, before route handling. Role changes take a conflicting User write lock first, so a request either resolves the old role before a change or sees the committed revocation afterwards. The transaction is not marked read-only because PostgreSQL forbids locking selects in a read-only transaction. The lock does not span the whole HTTP request.

Any failed step throws `AuthenticationRequiredException`. Role claims are never read from the token. Because the role is read on every request, losing a staff role changes access on the next request. Persistence and transaction exceptions propagate unchanged; the bearer filter turns them into `500 INTERNAL_ERROR`.

`BearerAccessTokenFilter` makes the whole `CurrentUser` the Spring Security principal and grants exactly its `authorities`. Controllers read `profile` (`UserController`), the IDs (`ProfileController`) or the roles (`StaffController`) from it.

## Verification

`CurrentUserAuthenticationTest` covers the active-session profile, roles and authorities, rejection of invalid tokens before repository access, revoked or expired sessions and unusable verifiers. `ConcurrentRoleChangeIT` forces Admin search/detail authentication versus promotion in both serial orders, proves actual PostgreSQL lock waiting and rejects the old token afterwards. `ProfileIT` and `RoleAuthorizationIT` cover it through real HTTP and PostgreSQL.
