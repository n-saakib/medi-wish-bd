# `AccountClosureMigrationIT.java`

Source: [`src/test/java/bd/mediwish/user/AccountClosureMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/user/AccountClosureMigrationIT.java)

Ticket 46 IT-46-07 (tags `integration`, `migration`; no cross-story tag in the plan): changeset `046-account-closure-requested-at`, with `migrate(db, partial)` stopping before it by id and returning the id of the changeset before it.

- Empty schema: applied once by id, `users.closure_requested_at` is a nullable `timestamptz`, `ck_users_closure_requested` exists, a rerun is a no-op.
- Upgrade: over ACTIVE Customers and staff, one Customer set to `CLOSURE_REQUESTED` by SQL before the upgrade (still closing afterwards, with a null time), Orders in all eight statuses, a guest Order, an active and a voided collection, a refund request and a cart line, every row is unchanged (users compared without the new column), the column is null everywhere, `ck_users_account_state` is unchanged and no table is added.
- Ticket 49 (test-first): the "no new table" comparison ignores `most_sold_runs` and `most_sold_products`, which changeset `049-most-sold` adds after 046 in the full-changelog upgrade; it still proves 046 adds no table.
- Probes by name: `ck_users_closure_requested` refuses an ACTIVE row with a time by update and insert (`23514`) and accepts a `CLOSURE_REQUESTED` row with or without a time; microsecond precision round-trips; `ck_users_account_state` still refuses an unknown state.

Ticket 47 change: `migrate(db, Stop)` replaces the boolean: `BEFORE_046`, `THROUGH_046` and `HEAD`. The upgrade case (IT-46-07) now migrates up to and including 046 only (a Liquibase count update applies the next N changesets not yet run, so the resume case subtracts the already-applied ones; the case asserts that the last applied changeset is 046 and that `047-account-closed` is absent, so its "state check unchanged" and "rows unchanged apart from the new column" assertions keep their 046 meaning; 047 changes both, and IT-47-08 owns that upgrade); the empty-schema and probe cases run on the whole changelog and assert nothing 047 changes. The users snapshot also subtracts `closed_at`.
