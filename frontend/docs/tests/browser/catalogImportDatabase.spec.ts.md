# `tests/browser/catalogImportDatabase.spec.ts`

Source: [`../../../tests/browser/catalogImportDatabase.spec.ts`](../../../tests/browser/catalogImportDatabase.spec.ts)

## Purpose

Ticket 21's database guarantees (changeset `021-catalog-imports`, plan §4.0.6), checked with `psql` in the run's schema after the test API has migrated it. Each check runs in a transaction that is rolled back ([`rolledBackSql`](testApi.ts.md)), so no row is left behind. Tagged `@t21` and `@t21-T2`.

## Tests

- **E2E-21-13** — `catalog_imports` has exactly the columns `id`, `file_sha256`, `occurred_at`, `actor_user_id`, the four counts, `request_id` and Ticket 22.01's `derived_cells_ignored` count (migration 022), with their types, read from `information_schema` in the run schema and compared exactly, so no column holds a file name, bytes or cell values. After a valid insert as a positive control, the database refuses a non-hex hash (`ck_catalog_imports_sha256`), a count of 1,001 (`ck_catalog_imports_counts`) and a second creating row with the same hash (`uk_catalog_imports_creating_file`), and accepts two non-creating rows with the same hash.

## Verification

Run with `npm run test:browser -- --grep @t21-T2` inside a plan §2.5 browser run. Before the migration exists the test fails on the column list (`catalog_imports` does not exist).
