# `AccountRecoveryMigrationIT.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryMigrationIT.java)

Tags `integration` and `migration`. Uses `TestDatabase` on a run-owned PostgreSQL 18 database.

- A fresh install creates `account_recovery_checks`, its constraints, the live-code partial unique index and the target index.
- An upgrade stopped just before `024-account-recovery` keeps earlier fixture rows and then applies the changeset.
- Each `CHECK` constraint rejects bad rows (`23514`); the command id and the one-live-code-per-target index reject duplicates (`23505`); deleting a User sets the actor and target references to null.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
