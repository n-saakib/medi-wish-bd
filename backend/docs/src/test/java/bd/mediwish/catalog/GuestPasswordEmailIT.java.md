# `GuestPasswordEmailIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestPasswordEmailIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestPasswordEmailIT.java)

Ticket 32 I1 (C1 to C7, C9) and R1 on real PostgreSQL with Orders placed over HTTP and `ControlledNotificationProviders`; the worker is off except in C3. 7 tests:

- A send reaches only the normalized checkout email once, records `SENT` with the message id and request id and no secret, and writes no outbox or delivery row. The placement replay, the tracking view, the staff detail and the staff search of that Order do not carry the email (C1, C9).
- `REJECT`/`UNAVAILABLE` are `FAILED`, `UNKNOWN`/`THROW` are `UNKNOWN`, and the password still opens the Order (C2).
- A send cut by a restart (immediate shutdown; a temporary trigger refuses the interrupted call's outcome update, so its result is lost with the old process; worker then on) stays `SENDING`, is never resent and replays as `UNKNOWN`; no table or captured log holds the password, `$argon2id` or the email (C3).
- The same command in turn or in parallel sends once; on another Order it is `409 ID_CONFLICT` (C4).
- The per-Order cap of 3 and the shared Ticket 30 limiter answer `429` (C5).
- With the option off, or without an email, the send is `409 PASSWORD_EMAIL_UNAVAILABLE` with no call and no row; a placement with the option off answers `passwordEmail:false` but keeps the email; placements replay, and with another email are `409`. With the option off the worker still sends SMS and EMAIL for an account Order and only SMS for a guest Order that has an email, and switching the option writes no event and no delivery (C6, R1).
- Only the placing session with the CSRF token and the current password of a guest Order may send; a body that names an address or carries only a command id is `400` (C7, R1).

The changeset's CHECKs are in [`GuestPasswordRegenerationIT`](GuestPasswordRegenerationIT.java.md); its install and upgrade are in [`ChangelogMigrationIT`](../migration/ChangelogMigrationIT.java.md).
