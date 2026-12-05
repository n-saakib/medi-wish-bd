# `AccountRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryIT.java)

## Purpose

Ticket 07 integration and contract tests (`integration`, `contract`) for support-assisted Customer recovery, through real HTTP on an owned PostgreSQL schema with every migration applied. Each test registers its own Admin and Customers through `AuthApi`, so tests do not share counters or codes.

- **I1-01** A `NOT_VERIFIED` check returns the exact result keys with a null code and expiry, records one row without a verifier, and leaves the Customer's whole `users` row and role, sessions and sign-in unchanged; a code issued earlier by another Admin stays live and later completes. A second Customer is untouched.
- **I1-02** A `VERIFIED` check returns the exact keys, `no-store`, a `XXXX-XXXX-XXXX` Crockford code and a 30-minute expiry. The stored `code_hash` is 64 lower-case hex and equals `RefreshTokenHasher.hash` of the normalized code; neither form of the code appears in any `account_recovery_checks` or `security_audit_events` row, nor in the overview, whose history row has exact keys.
- **I1-03/I1-04** Completion (lower-case code accepted) answers an empty `204` without cookies; the old password fails, the new one signs in; both earlier access tokens and refresh cookies are refused, both sessions are revoked with `account-recovery`, another Customer's session stays; contacts, role, state and versions are unchanged; `completed_at` is set and one `ACCOUNT_RECOVERY_COMPLETED` audit row exists. The same code again is `400 RECOVERY_CODE_INVALID`.
- **I1-05** Every error of plan §4.6 (`RECOVERY_REFUSED`, `NOT_FOUND`, `INVALID_REQUEST`, `AUTHENTICATION_REQUIRED`, `ACCESS_DENIED`, `ID_CONFLICT`, `RECOVERY_CODE_INVALID`, `CURRENT_PASSWORD_INVALID` five times, then `TOO_MANY_ATTEMPTS` even with the right password) uses the bounded envelope; the overview shapes for `ELIGIBLE`, `SELF` and `NOT_CUSTOMER` and the empty `204` match the frozen contract.
- **I1-06** In its own application: a code issued before `TestApplication.restart()` completes after it, and replaying a recorded `commandId` after the restart returns the same check id and time, `replayed: true` and no code, with one row.
- **I1-07** (`sanity`, 30 s timeout) check → completion → sign-in with the new password; the recovered Customer's token is `403` on the Admin command.
- **X-03** A refresh token rotated before completion is refused afterwards with the cookie cleared (Ticket 03).
- **X-08** A Customer promoted to DeliveryPerson after a code was issued cannot complete (`400`, old password still works, eligibility `NOT_CUSTOMER`); a Moderator is `403` on both Admin routes (Ticket 08).
- **X-11** A `CLOSURE_REQUESTED` Customer completes and keeps the state, and profile edits stay `409 ACCOUNT_CLOSING`; an active Customer changes mobile in the profile with the new password while the old one is `CURRENT_PASSWORD_INVALID`. The Admin's wrong recovery passwords and wrong own-profile confirmations share one counter: three plus two exhaust it for both routes (Ticket 11).
- **X-13** The role detail, Ticket 13 profile detail and recovery overview load together with unchanged key sets, none carries the code, an older check whose actor is gone (`actor_user_id` null, inserted by SQL) is still listed with `actorUsername: null` (the overview's left join), and only the profile read adds an `admin_profile_access_events` row (Ticket 13).
- **X-24** is not run: Ticket 24's account cart is not on this branch.

Static helpers shared with the other Ticket 07 ITs: `userRow` (the `users` row as text plus the role), `contactRow`, `audits`, `checks`, `wrongCode` and the key arrays `RESULT`, `OVERVIEW`, `HISTORY`. Captured logs must omit every tracked secret after each test.
