# `SessionService.java`

Source: [`src/main/java/bd/mediwish/auth/SessionService.java`](../../../../../../../src/main/java/bd/mediwish/auth/SessionService.java)

## Purpose

Package-private transactional owner of session-family and refresh-generation state. Password creation returns `PasswordSession(lockedUser, credential)` so sign-in issues from the locked role; refresh receives a typed `SessionCredential(userId, sessionId, refreshToken, expiresAt)`. Callers never touch repository rows or digests.

## Operations

| Member | Behavior |
| --- | --- |
| `create(userId, verifiedPasswordHash)` | Locks the current User FOR SHARE, rejects a verifier that changed since the password was checked with `AuthenticationFailedException`, then creates the family with the refresh lifetime and generation zero with a random 32-byte, unpadded Base64URL refresh value; only its `RefreshTokenHasher` digest is stored. |
| `rotate(presentedToken)` | Locks the presented generation, then its family using the token scalar session ID without initializing the Session first. This makes a refresh waiting behind a role-change revocation read the committed revoked state instead of reusing stale managed state. A consumed generation revokes the family with `REFRESH_REPLAY` and throws `SessionReplayException`, committing the revocation. An unknown value or a revoked or expired family or generation throws `AuthenticationRequiredException`. Otherwise it consumes the generation, touches the family and issues the next generation with the family's unchanged absolute expiry. |
| `revokeByRefreshTokens(tokens, reason)` | In one transaction, locks the families of the known values in ID order and revokes each; unknown values are ignored, so logout stays idempotent, and an empty list queries nothing. It never locks a refresh-token row: `rotate` locks the token before the family, so a logout that also locked tokens could deadlock with it. |
| `revoke(sessionId, reason)` | Locks and revokes one family if it exists. |
| `revokeAllForUser(userId, reason)` | Locks and revokes every active family of a User. `FirstAdminProvisioningService` calls it with `STAFF_PROVISIONED`; role changes call it with `ROLE_CHANGED` in the same transaction as replacement, version and audit; account-recovery completion calls it with `ACCOUNT_RECOVERY` after locking the User and the live code, in the same transaction as the password change. |
| `revokeOthersForUser(userId, keepSessionId, reason)` | Locks the User's active families in ID order and revokes all but the submitting session. `ContactChangeSecurity` calls it with `EMAIL_CHANGED` or `MOBILE_CHANGED`. |
| `requireActive(sessionId, userId, at)` | Non-mutating check that the family exists, belongs to the User, is unrevoked and has not expired; otherwise throws `AuthenticationRequiredException`. |

Revocation reasons come from `RevocationReason`. Raw refresh values exist only in the returned credential and are never logged. Refresh generations remain as replay history and are refused through their revoked family.

## Lock order

Password creation, role changes and contact changes lock User before sessions. Bearer authentication also takes User FOR SHARE first; `requireActive` joins its caller's transaction, so the session check cannot be combined with a role committed by a concurrent promotion. A sign-in finishing first is included in role-change revocation; a role change finishing first makes sign-in read the new role. Any future session creation or revoke-all writer must preserve this order. Refresh never takes the User lock.

## Verification

`SessionServiceTest` covers creation, rotation with fixed expiry, replay revocation, rejection of unknown, revoked and expired values, revocation by refresh values (and none for an empty list), revocation by session id (an unknown id writes nothing), revoke-all, revoke-others and active-session binding. `ConcurrentSessionIT`, `SessionRestartIT`, `SessionIT` and `FirstAdminProvisioningIT` cover locking, restart durability and revoke-all against PostgreSQL.
