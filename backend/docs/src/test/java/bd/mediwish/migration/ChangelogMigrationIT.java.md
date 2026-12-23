# `ChangelogMigrationIT.java`

Source: [`src/test/java/bd/mediwish/migration/ChangelogMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/migration/ChangelogMigrationIT.java)

## Purpose

The whole Liquibase changelog on run-owned schemas, without the application. Tags: `integration`, `regression`, `migration`.

- **Fresh install:** the applied change sets are the file's, in the released order written as a literal list; only `catalog_version`, `store_settings` and `most_sold_runs` have their start row; `021-search-trigram-extension` is `MARK_RAN` with `pg_trgm` in `public`; a second run adds nothing, and the changelog cut before `015-product-images` (an older build) still runs over the newer schema and changes nothing. One table pins the column names, types and nullability of `saved_addresses`, `saved_address_changes`, `cart_lines`, `cart_merges`, `order_revisions`, `order_revision_lines`, `cancellation_requests` and `cancellation_request_notes`.
- **Upgrade:** from `003` the changelog is applied one change set at a time over seeded rows. After every step each older table has the same rows over its old columns, a new table is empty apart from its start rows, and the step's defaults hold on old rows. The store settings hold values other than the defaults from `032` on, so a later step that reset them would fail. A failure names the change set. At the end every table has a row, the schema objects equal a fresh install's and a second run changes nothing.
- **Preconditions:** `009-unique-user-email` (without naming the email) and `011-staff-role-changes` stop and leave the schema and rows as they were.
- **Single-row tables:** `staff_bootstrap`, `catalog_version`, `environment_identity` and `most_sold_runs` refuse a second or invalid row, each by constraint name.

A ticket that adds a change set adds its id to the list; a new table also needs a seeded row in the upgrade walk, and a changed column a default check there.

## Running it alone

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test@default failsafe:verify@default "-Dit.test=ChangelogMigrationIT"
```

## Verification

Ticket 68 (2026-12-23): 5/5 passed on cluster 55433. Replaces the install, second-run and upgrade cases of the per-change-set migration tests.
