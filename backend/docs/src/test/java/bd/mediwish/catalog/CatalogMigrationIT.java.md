# `CatalogMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogMigrationIT.java)

## Purpose

What the database refuses for the catalog and the rows that point at it, on one migrated run-owned schema without an application. Tags: `integration`, `regression`, `migration`. Each refusal is checked by SQLState and constraint name; every test creates its own rows.

- **Products and images:** kind, Medicine and Equipment fields, price and MRP bounds (no `NaN`), image bounds, type, key owner, one image per position and object key, retired ids; no picture bytes in the database; no stock or inventory table.
- **Discounts:** one target, kind, value, percent and amount ranges, dates, change type; the column list, `numeric(9,2)`/`numeric(4,2)` money, `ended_at` as `timestamptz`, `starts_on` as `date` and the partial indexes.
- **Imports:** the stored columns (no file name or cell value), hash and count bounds, one creating import per file.
- **Cart and Most Sold:** quantity, position, seen price, one line per Product, merge ids and JSON outcomes, positive units and one rank row per Product.
- **History blocks deletes:** a Product, Category or Discount that is referenced cannot be deleted.

Upgrades that keep existing catalog rows are in [`ChangelogMigrationIT`](../migration/ChangelogMigrationIT.java.md).

## Running it alone

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test@default failsafe:verify@default "-Dit.test=CatalogMigrationIT"
```

## Verification

Ticket 68 (2026-12-23): 6/6 passed on cluster 55433. Also carries the constraint cases of the former product image, catalog import, Discount and account cart migration tests.
