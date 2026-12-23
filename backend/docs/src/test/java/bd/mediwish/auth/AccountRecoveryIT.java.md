# `AccountRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryIT.java)

## Purpose

Ticket 07 support-assisted Customer recovery (`integration`, `contract`, `security`, `regression`) through real HTTP on one owned PostgreSQL schema with every migration applied. The real Super Admin is provisioned once; each test registers its own Customers, and Admins where a test counts attempts, so tests do not share counters or codes.

- **I1-01** A `NOT_VERIFIED` check returns the exact result keys with a null code and expiry, records one row without a verifier, and leaves the Customer's `users` row and role, sessions and sign-in unchanged; a code issued earlier by another Admin stays live and later completes. A second Customer is untouched.
- **I1-02** A `VERIFIED` check by the Super Admin returns the exact keys, `no-store`, a `XXXX-XXXX-XXXX` Crockford code and a 30-minute expiry. The stored `code_hash` equals `RefreshTokenHasher.hash` of the normalized code; neither form of the code is in any check or audit row, nor in the overview, whose history row has exact keys.
- **I1-03, I1-04, I1-07, X-03, X-24** (`sanity`) Completion (lower-case code accepted) answers an empty `204` without cookies and writes only `users`, `user_sessions`, `account_recovery_checks` and `security_audit_events`; every other table, including a filled account cart, hashes as before (`AuthApi.tableHashes`). The old password fails and the new one signs in; a rotated refresh token is refused with the cookie cleared; both sessions are revoked with `account-recovery` while another Customer's stays; contacts, role, state and versions are unchanged; the check is completed and audited once. The same code again is `400 RECOVERY_CODE_INVALID`.
- **I1-05** Five wrong Admin passwords are `400 CURRENT_PASSWORD_INVALID`, then the right one is `429 TOO_MANY_ATTEMPTS` and no row is written.
- **R1-02** A Moderator, another Admin, the Super Admin and the Admin themself show `NOT_CUSTOMER` or `SELF` and get `409 RECOVERY_REFUSED` with the right and a wrong password; an unknown id is `404`. No row, no User change, no revoked session and no password counter.
- **S-01, S-03** with E2E-07-24: every unusable username (another Customer, unknown, a Moderator, the mobile, the email) gets one and the same `400 RECOVERY_CODE_INVALID` body apart from the request id; a short code, a short password, an extra key and a bad id are `400 INVALID_REQUEST`; none of these counts. A code sent for another Customer with a live code counts against the named Customer only, and the owner's code still completes.
- **S-04** After a full journey (both outcomes, wrong Admin password, wrong code, replay, `409 ID_CONFLICT`, completion, sign-in) the replay, conflict and overview bodies and the check, audit and attempt rows contain no code, password, contact or username.
- **S-05** Five wrong codes end the code (`wrong_codes = 5`) and the right one is then refused; an expired code (moved back by SQL) is hidden, refused and ended without counting.
- **X-11** A closing Customer completes and keeps the state; an active Customer confirms a mobile change with the new password only; the Admin's wrong recovery passwords and wrong own-profile confirmations share one counter (Ticket 11).
- **X-13** Role detail, profile detail and recovery overview load together with unchanged key sets and no code, a check whose actor is gone is listed with `actorUsername: null`, and only the profile read is access-audited (Ticket 13).
- **Statement counts** (`sanity`) The overview uses the same number of statements (at most 8) with 1 and with 20 history rows; a confirmed check, an unconfirmed check and a completion each use at most 20.

A role below Admin on the two Admin routes, bad bodies beyond the ones above and stale Admin sessions are covered by `catalog/RouteAccessIT` and the controller unit tests. Static helpers shared with `ConcurrentAccountRecoveryIT`: `userRow`, `contactRow`, `audits`, `checks`, `wrongCode` and the key arrays. Captured logs must omit every tracked secret after each test.
