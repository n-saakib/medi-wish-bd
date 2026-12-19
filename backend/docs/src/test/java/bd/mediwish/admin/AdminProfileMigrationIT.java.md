# `AdminProfileMigrationIT.java`

Source: [`src/test/java/bd/mediwish/admin/AdminProfileMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/admin/AdminProfileMigrationIT.java)

## Purpose

Runs Liquibase on isolated PostgreSQL schemas. An upgrade stopped immediately before 020 retains complete users, roles, session, current-password attempt and saved-address rows unchanged; the additive audit table starts empty. A fresh installation records the changeset.

Valid view/search rows establish fixtures. Copies with one invalid kind, data group, filter, subject or count fail SQLSTATE 23514 and the exact named CHECK constraint. Deleting the subject then actor retains both audit rows and sets their foreign keys to null. Applied history is untouched, with no destructive audit rollback. This fixture uses guarded TestDatabase ownership and closes each schema.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.
