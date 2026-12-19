# `AccountCartMigrationIT.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartMigrationIT.java)

Liquibase tests of changeset `023-account-cart` on run-owned schemas (Ticket 24 M-1 to M-4, tags `integration`, `migration`): M-1 the whole changelog installs both empty tables with the planned column types (`seen_price` `numeric(9,2)`, `outcome` `jsonb`) and records `023-account-cart` once (a later changeset, such as Ticket 07's `024-account-recovery`, may follow it); M-2 an upgrade from `022-catalog-version` leaves a User, its role, a session and a Product byte-identical (`to_jsonb`) and both tables empty; M-3 the constraints refuse quantity 0 and 100, a duplicate `(user, product)`, a duplicate `(user, position)`, a zero or oversized seen price, unknown User and Product references, a duplicate `(user, merge_id)`, invalid JSON and missing `NOT NULL` values; M-4 running the changelog again executes nothing and changes no row. 4 tests.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
