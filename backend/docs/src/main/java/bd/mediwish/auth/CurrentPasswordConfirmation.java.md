# `CurrentPasswordConfirmation.java`

Source: [CurrentPasswordConfirmation.java](../../../../../../../src/main/java/bd/mediwish/auth/CurrentPasswordConfirmation.java)

Public component that `ProfileService` calls when a profile update changes the email or the mobile, that `AccountClosureService` calls (Ticket 46) before an Account Closure request, and that `AccountRecoveryService.recordCheck` calls for the Admin's password on every recovery command (replays included). All three callers share the one per-User counter. `confirm(user, password)` runs in the caller's transaction (`MANDATORY`) under its User lock:

- While the User's window holds `app.auth.current-password.attempts-per-window` (5) wrong attempts and `window` (PT1H) has not passed since its first failure, it throws `TooManyAttemptsException` (`429 TOO_MANY_ATTEMPTS`) without running Argon2, even for the right password.
- A missing, blank or wrong password saves the incremented counter, records `CURRENT_PASSWORD_FAILED` and throws `CurrentPasswordInvalidException` (`400 CURRENT_PASSWORD_INVALID`). Both `confirm` (a participating `MANDATORY` transaction) and `ProfileService.update` use `noRollbackFor` for that exception, so the shared transaction is not marked rollback-only and the counter and audit row commit.
- A correct password deletes the counter row; the deletion commits only with the successful change, so a later refusal in the same save (stale version, duplicate value) leaves earlier failures counted.

No password, hash or contact value is logged, audited or returned.
