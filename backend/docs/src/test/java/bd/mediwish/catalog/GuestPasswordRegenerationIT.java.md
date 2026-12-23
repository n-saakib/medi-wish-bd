# `GuestPasswordRegenerationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java)

Ticket 45 I1 (C1 to C11) on real PostgreSQL with Orders placed over HTTP, tagged `integration` and `contract` (two methods also `regression` and `security`). Passwords, notes and verifiers are compared, never printed. 9 tests:

- **Verified (C1, C6).** Moderator and Admin each regenerate, using all four methods: the password is shown once, the old password and every earlier tracking cookie stop working, the new one works, and one audit row is written. A second guest Order with the same mobile keeps its verifier, version, rows and password.
- **Not verified (C2).** Only the audit row is written; the Order and its password are unchanged.
- **Replay (C3).** The same command id answers `replayed: true` without a password and writes nothing; a new command id rotates again.
- **Races (C4, C5).** Two different commands at one version make one password and one `409 STALE_UPDATE`; the same command twice at once makes one password and one replay; a credential reset after the staff read leaves both outcomes stale.
- **Refusals (C7, C10).** An account Order is `404` for both roles and both outcomes, and its User, role and session rows are unchanged; unknown and malformed Order ids are `404`; a malformed body and one naming a mobile are `400`; a command id belongs to one Order, actor and outcome (`409 ID_CONFLICT`); the largest version is `409`, and a 500-character note with a line break is stored.
- **Projection and logs (C8, C10).** The detail carries `guestAccess.credentialVersion`; no answer holds the secrets, and no captured log holds them, the Order id, the Tracking Number or the mobile after fresh, replayed, not-verified, stale, conflicting, not-found and invalid commands.
- **Constraints (C9, Ticket 32 C8).** `guest_password_regenerations` has its columns, `NOT NULL` set and `(order_id, occurred_at)` index; its CHECKs, the one of `orders.guest_email`, and those of `store_settings` and `guest_password_emails` refuse invalid rows; a deleted actor leaves the audit row.

Request body shapes are unit-tested in [`GuestPasswordRequestsTest`](../order/GuestPasswordRequestsTest.java.md), roles and body bounds in [`RouteAccessIT`](RouteAccessIT.java.md), and the changelog's install and upgrade in [`ChangelogMigrationIT`](../migration/ChangelogMigrationIT.java.md).
