# `GuestPasswordRegenerationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java)

Ticket 45 I1 (C1 to C9) on real PostgreSQL with Orders placed over HTTP. Passwords, notes and verifiers are compared, never printed.

- **Verified (C1).** Moderator and Admin each regenerate: the password is shown once, the old password and every earlier tracking cookie stop working, the new one works, and one audit row is written.
- **Not verified (C2).** Only the audit row is written; the Order and its password are unchanged.
- **Replay (C3).** The same command id answers `replayed: true` without a password and writes nothing; a new command id rotates again.
- **Races (C4, C5).** Two different commands at one version make one password and one `409 STALE_UPDATE`; the same command twice at once makes one password and one replay; a credential reset after the staff read leaves both outcomes stale.
- **Isolation (C6).** A sibling guest Order with the same mobile and the target's other data are untouched.
- **Refusals (C7).** Account, unknown and malformed Orders are `404`; a command id belongs to one Order, actor and outcome (`409 ID_CONFLICT`); malformed bodies are `400` and write nothing.
- **Projection and logs (C8).** The detail carries `guestAccess.credentialVersion`; no answer or log holds the secrets.
- **Migration (C9).** The full changelog creates the table with its checks; an upgrade from `044` keeps every row and adds only the empty audit table. The upgrade applies only the next changeset (`migrateOnly`, asserting it is `045`), so later changesets such as `027-online-payment-start` and `032-guest-password-email`, which run after 045 in the changelog, are not counted as new tables.

Ticket 32: the 044 upgrade compares rows as `to_jsonb(r) - 'guest_email'`, and "only one new table" compares the set of table names before and after, which must be exactly `guest_password_regenerations`.
