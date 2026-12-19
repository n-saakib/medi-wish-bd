# `AccountClosureMigrationIT.java`

Source: [`src/test/java/bd/mediwish/user/AccountClosureMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/user/AccountClosureMigrationIT.java)

Ticket 46 IT-46-07 (tags `integration`, `migration`; no cross-story tag in the plan): changeset `046-account-closure-requested-at`, with `migrate(db, partial)` stopping before it by id and returning the id of the changeset before it.

- Empty schema: applied once by id, `users.closure_requested_at` is a nullable `timestamptz`, `ck_users_closure_requested` exists, a rerun is a no-op.
- Upgrade: over ACTIVE Customers and staff, one Customer set to `CLOSURE_REQUESTED` by SQL before the upgrade (still closing afterwards, with a null time), Orders in all eight statuses, a guest Order, an active and a voided collection, a refund request and a cart line, every row is unchanged (users compared without the new column), the column is null everywhere, `ck_users_account_state` is unchanged and no table is added.
- Ticket 49 (test-first): the "no new table" comparison ignores `most_sold_runs` and `most_sold_products`, which changeset `049-most-sold` adds after 046 in the full-changelog upgrade; it still proves 046 adds no table.
- Probes by name: `ck_users_closure_requested` refuses an ACTIVE row with a time by update and insert (`23514`) and accepts a `CLOSURE_REQUESTED` row with or without a time; microsecond precision round-trips; `ck_users_account_state` still refuses an unknown state.
