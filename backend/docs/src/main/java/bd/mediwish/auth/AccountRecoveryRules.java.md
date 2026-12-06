# `AccountRecoveryRules.java`

Source: [`src/main/java/bd/mediwish/auth/AccountRecoveryRules.java`](../../../../../../../src/main/java/bd/mediwish/auth/AccountRecoveryRules.java)

Pure Ticket 07 rules, independent of HTTP and persistence (like `RoleChangePolicy`).

- `decide(actorRole, actorId, targetId, targetRole)`, in order: an actor that is not `ADMIN` → `ACTOR_DENIED` (`403`); the Admin's own account → `SELF`; a target whose role is not `CUSTOMER` (the Super Admin included) → `NOT_CUSTOMER`; otherwise `ELIGIBLE`. A command refuses `SELF`/`NOT_CUSTOMER` with `409 RECOVERY_REFUSED`; the overview returns them as its `eligibility`.
- Policy constants, not runtime configuration: `CODE_LIFETIME` 30 minutes, `MAX_WRONG_CODES` 5, `HISTORY_SIZE` 20.
- `newCode(SecureRandom)`: 12 symbols from Crockford base32 `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (60 bits), in normalized form. `display` adds the dashes (`XXXX-XXXX-XXXX`). `normalize` upper-cases, drops spaces and `-`, maps `O→0` and `I`/`L→1`, and returns `null` unless exactly 12 alphabet symbols remain (`U` and any other symbol are rejected).
- `verifier` is `RefreshTokenHasher.hash` (unsalted SHA-256 hex): the code is random, high-entropy and short-lived, and Ticket 62 removed the recovery HMAC key. `matches` compares the two hex digests with `MessageDigest.isEqual` (constant time).
- `usable(check, now)`: a live hash, `now` strictly before `codeExpiresAt`, and fewer than 5 wrong codes.

`AccountRecoveryRulesTest` covers U1-01, U1-02, U1-04 and U1-05.
