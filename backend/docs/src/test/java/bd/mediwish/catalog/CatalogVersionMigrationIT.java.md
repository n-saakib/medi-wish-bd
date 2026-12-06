# `CatalogVersionMigrationIT.java`

Ticket 20 migration test on real PostgreSQL 18 in a guarded disposable schema. Parameterized over an empty schema and an occupied one upgraded from `022-catalog-import-derived-cells` (Ticket 22.01, the changeset just before it); Liquibase stops after `022-catalog-version` (later changesets may follow it on `dev`). An existing Product row is unchanged. Exactly one row exists with `id = 1`, a generated `generation`, `version = 0` and `updated_at`. A second row is refused by `ck_catalog_version_singleton` (23514), a duplicate id by the primary key (23505), a negative version by `ck_catalog_version_non_negative` (23514) and a null generation (23502); the production `UPDATE` updates exactly one row. Tags `integration`, `migration`.

Ticket 24 appends `023-account-cart` after `022-catalog-version`. The test already migrates only up to its own changeset, so no change was needed; it passed unchanged on 2026-12-05 (2 of 2) with `023` in the changelog.
