# `AccountRecoveryService.java`

Source: [`src/main/java/bd/mediwish/auth/AccountRecoveryService.java`](../../../../../../../src/main/java/bd/mediwish/auth/AccountRecoveryService.java)

Ticket 07 support-assisted Customer recovery. Lock order on every write: `users` rows, then `current_password_attempt_limits`, then `account_recovery_checks`, then `user_sessions`.

**`overview(actor, targetId)`** (read-only): unknown target → `UserNotFoundException` (`404`). `eligibility` is `AccountRecoveryRules.decide` with the caller as actor (`ACTOR_DENIED` → `AccessDeniedException`). `pendingCodeExpiresAt` comes from the unlocked live-code query and is set only for a usable code. `checks` holds the newest 20 rows. No code, hash, wrong-code count or contact is returned.

**`recordCheck(actor, targetId, CheckCommand)`** (`@Transactional(noRollbackFor = CurrentPasswordInvalidException.class)`), in order:
1. Lock actor and target with `findAllByIdForUpdate` (UUID order). Missing actor → `AuthenticationRequiredException`; inactive session (`SessionService.requireActive`) → `AccessDeniedException`; missing target → `UserNotFoundException`.
2. Rules on the locked rows: not Admin → `AccessDeniedException`; `SELF`/`NOT_CUSTOMER` → `AccountRecoveryRefusedException` (`409 RECOVERY_REFUSED`). A refused target never runs Argon2 or moves the Admin's password counter.
3. `CurrentPasswordConfirmation.confirm(caller, password)`: wrong → counted, audited, `400 CURRENT_PASSWORD_INVALID` (the counter commits); window exhausted → `429`. Checked on replays too.
4. Replay: the same `commandId` with the same actor, target, method and outcome returns the recorded metadata with `recoveryCode` and `codeExpiresAt` null and `replayed: true`; any difference → `RecoveryCommandConflictException` (`409 ID_CONFLICT`). Nothing is written.
5. `VERIFIED`: `endLiveCodes(target)`, then a new code and a row holding only its SHA-256 verifier and `occurred_at + 30 min`. `NOT_VERIFIED`: the row only; an earlier live code stays valid.

The result is a plain record; the code appears only in this one response (`RequestCorrelationFilter` sets `Cache-Control: no-store`). Times are truncated to microseconds to match PostgreSQL.

**`complete(username, normalizedCode, newPassword)`** (not transactional): Argon2-encodes the new password first, outside any lock, then runs one `TransactionTemplate` that returns whether it completed: lock the User by username (`findByUsernameForUpdate`); none or not a `CUSTOMER` → invalid; lock the live code, none → invalid; expired or voided → end the code, invalid; wrong → count it (the fifth ends it), audit `ACCOUNT_RECOVERY_CODE_FAILED`, invalid; right → `User.replacePasswordHash`, end the code and set `completed_at`, `SessionService.revokeAllForUser(id, ACCOUNT_RECOVERY)`, audit `ACCOUNT_RECOVERY_COMPLETED`. After the commit, invalid throws `RecoveryCodeInvalidException` (`400 RECOVERY_CODE_INVALID`), so counted failures persist. Role, contacts, `profile_version`, `account_state`, addresses and the password attempt-limit row are never touched.

Records holding the password (`CheckCommand`) or the code (`CheckResult`) override `toString()`. Nothing secret is logged or audited. `AccountRecoveryServiceTest` covers U1-06 to U1-10 and the refusal paths.

Ticket 47 (D10): a `CLOSED` target is gone for recovery. `overview` and `recordCheck` answer `UserNotFoundException` (`404 NOT_FOUND`) for it, before the Admin password is checked and with no check row or code written; `complete` filters a `CLOSED` account out of the username lookup, so the Customer gets the usual `RecoveryCodeInvalidException` and no password or session changes (`User.replacePasswordHash` also refuses it). Completion ends a live code, so this is observable only for a former staff account, whose username survives; a Customer-only account is refused earlier as an unknown username. Covered by `AccountRecoveryServiceTest` and `AccountClosureCompletionSecurityIT`.
