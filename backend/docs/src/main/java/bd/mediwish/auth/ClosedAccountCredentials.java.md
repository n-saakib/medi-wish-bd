# `ClosedAccountCredentials.java`

Source: [`src/main/java/bd/mediwish/auth/ClosedAccountCredentials.java`](../../../../../../../src/main/java/bd/mediwish/auth/ClosedAccountCredentials.java)

The credential half of Account Closure completion (Ticket 47): the one public entry from the `closure` package into `auth`, so the package-private `SessionService`, repositories and audit log are not duplicated or exposed.

- **`retire(userId)`** (`@Transactional(propagation = MANDATORY)`: it runs only inside the completion's transaction, with the `users` row already locked): `SessionService.revokeAllForUser(userId, ACCOUNT_CLOSED)` (every session; their refresh tokens follow), `AccountRecoveryCheckRepository.endLiveCodes` (a live recovery code ends; the check row stays as audit), `CurrentPasswordAttemptLimitRepository.deleteById` (the counter row), then one `SecurityAuditLog.record(ACCOUNT_CLOSED, userId, null)` row (subject id, no session). The unusable password marker is written by `User.completeClosure`, which makes sign-in, access tokens and refresh fail through the existing `PasswordVerifierPolicy` checks. A failing step propagates and rolls the completion back.
- **`hadStaffRole(userId)`**: whether any `user_role_changes` row targets the account (`UserRoleChangeRepository.existsByTargetUserId`). An account an Admin ever gave or took a role from (a demoted Moderator, the only route by which staff close) keeps its username, so the actor name in retained staff history stays readable; every other closed account is pseudonymised. Read once by the completion, before `User.completeClosure`.

Nothing is logged. Covered by `ClosedAccountCredentialsTest` and the `AccountClosureCompletion*IT` classes.
