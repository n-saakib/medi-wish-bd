# `AccountClosureCompletionMigrationIT.java`

Source: [`src/test/java/bd/mediwish/user/AccountClosureCompletionMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/user/AccountClosureCompletionMigrationIT.java)

Ticket 47 IT-47-08 (tags `integration`, `migration`): changeset `047-account-closed`; `migrate(db, beforeChangeset)` stops before it by id or applies the whole changelog.

- a: empty schema, applied once by id, `users.closed_at` is a nullable `timestamptz`, a rerun is a no-op.
- b: upgrade from the state after `046-account-closure-requested-at` over ACTIVE Customers and staff, Orders in every status, a collection, a voided collection, a refund request, a cart, and four closing Customers (request time set or null, with and without open work): no row changes (users compared without `closed_at`), no table is added, every closing account stays closing, `ck_users_account_state` now lists `CLOSED`.
- c: constraints probed by name (`23514`): `ck_users_account_state`, `ck_users_closed_at` (ACTIVE, `CLOSURE_REQUESTED` refuse the time; `CLOSED` needs it), `ck_users_mobile_present`, `ck_users_closed_profile` (one probe each for mobile, email, full name, date of birth, password hash); `users.mobile` is nullable; `ix_users_closing` is a partial index on `CLOSURE_REQUESTED`.
- d and e (each closing account holds an attempt counter, a cart line and a `cart_merges` row): the database is migrated to the state before 047, the 046-era rows are inserted by SQL, the application is started on it (its own Liquibase run applies 047, as `ProfileMigrationIT` does), and the first `ClosureSweep.runOnce()` completes both zero-count closing accounts with the completion effects and leaves both open-work accounts byte-for-byte unchanged; a second pass changes nothing.
- f (documented only): the changelog-tail pins gain `047-account-closed`, the `users`-row snapshot classes drop only `closed_at`, and `AccountClosureMigrationIT` stops through 046.

Test-run fix (2026-12-19): the per-account row snapshot compares the `users` row without `closed_at`, like the table snapshots.

Fix (2026-12-20): `tables()` leaves out `most_sold_%` tables, which Ticket 49's changesets add after 047 in the full changelog, so `upgradeChangesNoRow` ("no new table") compares only the tables the upgrade itself could add.
