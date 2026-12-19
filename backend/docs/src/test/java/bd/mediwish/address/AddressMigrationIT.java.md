# AddressMigrationIT.java

Source: [src/test/java/bd/mediwish/address/AddressMigrationIT.java](../../../../../../../src/test/java/bd/mediwish/address/AddressMigrationIT.java).

Exercises Ticket 12 observable address-book behavior against the real application and a guarded PostgreSQL 18 schema. Tests use synthetic values, the existing AuthApi client, and run-owned schema cleanup; no production test endpoint is added.

Runs the real complete Liquibase changelog and an upgrade located by changeset id 017-saved-addresses. Existing users/sessions remain unchanged, new tables are empty, composite/default constraints and field bounds refuse bad data, and both owner foreign keys cascade. Applied history is preserved; deployment recovery uses the previous jar with the additive schema intact.


The upgrade compares every pre-existing User and session field through JSONB snapshots.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
