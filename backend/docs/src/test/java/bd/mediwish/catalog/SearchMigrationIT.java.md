# `SearchMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/SearchMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/SearchMigrationIT.java)

## Purpose

Changeset `021-search-trigram-extension` on real run-owned schemas (e2e test plan 8.5). Tags: `integration`, `migration`. An empty schema migrates with one `MARK_RAN` row, `pg_trgm` in `public` and a callable `word_similarity` that is not in the run schema; an occupied `020` schema upgrades with identical tables, columns, indexes, constraints, functions and rows; a second run adds nothing.

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=SearchMigrationIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written test-first on 2026-12-01 at `00accb4` with uncommitted test files; it compiles against today's code and is expected to fail until the Ticket 19 route and changeset `021` exist. See [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
