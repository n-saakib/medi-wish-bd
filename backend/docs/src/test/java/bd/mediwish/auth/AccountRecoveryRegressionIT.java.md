# `AccountRecoveryRegressionIT.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryRegressionIT.java)

## Purpose

Ticket 07 regression and security tests (`integration`, `regression`, `security`) on one owned schema with the real Super Admin provisioned first.

- **R1-01** Moderator, DeliveryPerson and Customer tokens get `403 ACCESS_DENIED` on both Admin routes (`GET`/`POST /api/admin/users/{id}/account-recovery`, the only role-restricted routes the ticket adds; completion is public). The routes are listed by hand; `AccountRecoverySecurityTest` pins the `SecurityConfiguration` rule to exactly these two. Their own password is never checked and no row is written. The real Super Admin, as actor, reads a Customer's overview (`200`, `ELIGIBLE`) and records a `NOT_VERIFIED` check (`200`, one row with the Super Admin as actor).
- **R1-02** An Admin targeting a Moderator, another Admin, the Super Admin or themself gets `409 RECOVERY_REFUSED` with the right and with a wrong password; no row, the target's `users` row and role unchanged, no session revoked, and the Admin's password counter and `CURRENT_PASSWORD_FAILED` audits stay empty.
- **S-01** A code issued for one Customer fails with another Customer's username; the other Customer is unchanged and the owner's code is not counted and still completes.
- **S-02** An expired or logged-out Admin session is `401`; an Admin whose role was removed by SQL with the session kept is `403`; an Admin demoted through the role API is `401` with the old token and `403` after signing in again. No row is written.
- **S-03** Malformed Admin bodies (missing, extra and wrong-typed keys, lower-case enum, bad UUIDs, blank and 129-character passwords, non-object or broken JSON, 17 KiB, `text/plain`) and malformed completion bodies (invalid symbol, short and long codes, 5- and 31-character passwords, blank, 51-character and inner-NUL (`user\u0000name`) usernames, missing, extra and wrong-typed keys, 17 KiB) are all `400 INVALID_REQUEST`; `wrong_codes`, the Admin's counter and both failure audits stay at zero, and the code still completes.
- **S-04** After a full journey (unconfirmed check, confirmed check, wrong Admin password, wrong code, replay, completion, sign-in) the replay and overview bodies contain neither form of the code, any password, the mobile or the email; `account_recovery_checks`, `security_audit_events` and `current_password_attempt_limits` rows also contain no username. Error bodies and captured logs are scanned by `AuthApi` for every tracked value.
- **S-05** Five wrong codes are each `400`, then the right code is refused; five `ACCOUNT_RECOVERY_CODE_FAILED` rows, the code ended with `wrong_codes = 5`, the User unchanged and no pending code. An expired code (times moved back by SQL) is hidden from the overview, refused and ended without counting.
