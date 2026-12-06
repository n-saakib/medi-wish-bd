# `AccountCartMigrationIT.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartMigrationIT.java)

Liquibase tests of changeset `023-account-cart` on run-owned schemas (Ticket 24 M-1 to M-4, tags `integration`, `migration`): M-1 the whole changelog installs both empty tables with the planned column types (`seen_price` `numeric(9,2)`, `outcome` `jsonb`) and `023-account-cart` runs last; M-2 an upgrade from `022-catalog-version` leaves a User, its role, a session and a Product byte-identical (`to_jsonb`) and both tables empty; M-3 the constraints refuse quantity 0 and 100, a duplicate `(user, product)`, a duplicate `(user, position)`, a zero or oversized seen price, unknown User and Product references, a duplicate `(user, merge_id)`, invalid JSON and missing `NOT NULL` values; M-4 running the changelog again executes nothing and changes no row. 4 tests.
