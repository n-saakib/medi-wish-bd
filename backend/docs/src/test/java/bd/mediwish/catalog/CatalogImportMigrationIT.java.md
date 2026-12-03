# CatalogImportMigrationIT.java

Upgrades empty and occupied schemas from changeset 020 to `021-catalog-imports` on real PostgreSQL 18 through Liquibase in a guarded disposable schema. Existing Product rows are identical after the upgrade. Checks `ck_catalog_imports_sha256` and `ck_catalog_imports_counts` refusals (SQLState 23514), the `uk_catalog_imports_creating_file` duplicate refusal (23505), and that repeated hashes with zero created Products are allowed.
