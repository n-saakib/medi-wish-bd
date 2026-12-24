# `ProfileService.java`

Source: [`src/main/java/bd/mediwish/user/ProfileService.java`](../../../../../../../src/main/java/bd/mediwish/user/ProfileService.java)

`profile(userId)` reads the caller's profile in one projected query (`UserRepository.findProfileById`). A missing User requires authentication.

`update(userId, sessionId, edit)` runs in one transaction:

1. locks the User (`findByIdForUpdate`) and rejects a non-`ACTIVE` account;
2. validates and normalizes the edit with `ProfileRules`;
3. returns the current profile unchanged when nothing differs (identical-save no-op);
4. rejects a stale `version` with `STALE_UPDATE`;
5. when the email or mobile changes, calls `CurrentPasswordConfirmation.confirm`, which throws `CurrentPasswordInvalidException` (`400 CURRENT_PASSWORD_INVALID`) for a missing or wrong password and `TooManyAttemptsException` (`429`) over the limit;
6. rejects an email or mobile held by another User with `DUPLICATE_USER`;
7. applies the fields, bumps the profile version and flushes; SQL state 23505 becomes `DUPLICATE_USER`;
8. calls `ContactChangeSecurity.changed`, which audits `EMAIL_CHANGED` and/or `MOBILE_CHANGED` and revokes the User's other sessions.

Name and date-of-birth saves need no password. `noRollbackFor = CurrentPasswordInvalidException` keeps the counted wrong attempt. A rejected save after a correct password, such as a duplicate, leaves earlier wrong attempts unchanged; the counter is cleared only with a successful change. Argon2 runs inside this transaction only for this authenticated, limited operation. The change applies immediately and no message is sent. Covered by `ProfileServiceTest` and `UserProfileIT`.
