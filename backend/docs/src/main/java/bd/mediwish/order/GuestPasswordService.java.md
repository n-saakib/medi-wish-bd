# `GuestPasswordService.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordService.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordService.java)

Ticket 45 staff-assisted guest password regeneration (ADR-0030, plan D3 to D6) over [`GuestPasswordRepository`](GuestPasswordRepository.java.md), the application `PasswordEncoder` (Argon2id), `Clock` and `SecureRandom`.

`regenerate(orderId, command, actorId)`:

1. **Before the transaction.** For a `VERIFIED` command it generates the password ([`GuestPasswords`](GuestPasswords.java.md)) and its Argon2 verifier of the canonical form. Argon2 therefore never runs while the Order row is locked, and a `NOT_VERIFIED` command runs no Argon2 at all.
2. **One `READ_COMMITTED` transaction, in this order.** Lock the Order row (`FOR UPDATE`); an unknown Order or an account Order is `OrderNotFoundException` (`404`) before the command is read. Then the **replay check**, then the **version check**, then the write. The order matters: a retry after a lost answer carries the old version, so it must replay rather than answer `409`.
3. **Replay.** A recorded command id answers the same result with `replayed: true`, no password and no write, whatever the retry's version, methods or note. The same Order, actor and outcome replay; any other reuse of the id (another Order, actor or outcome) is `RecoveryCommandConflictException` (`409 ID_CONFLICT`). A `NOT_VERIFIED` replay answers the version it was recorded at.
4. **Stale.** A credential version other than the locked one is `StaleUpdateException` (`409 STALE_UPDATE`) for both outcomes, with nothing written.
5. **Write.** `VERIFIED` replaces the verifier and increments the credential version (which revokes the old password and every tracking cookie derived from the version); `NOT_VERIFIED` leaves the Order untouched. Both insert one audit row (command id, Order, actor, methods in name order, outcome, note, expected and resulting version, the clock's instant truncated to microseconds, the MDC `requestId`). The audit row holds no password, verifier or hash. Any failure rolls both writes back.

The password leaves only in the one fresh `VERIFIED` answer; it is never logged or stored. Accepted race: the same new command id sent at once for two different Orders can lose at the audit primary key as a `500`, because the replay check cannot see an uncommitted row of another Order; staff retry resolves it.

Covered by `GuestPasswordServiceTest` and `GuestPasswordRegenerationIT`.
