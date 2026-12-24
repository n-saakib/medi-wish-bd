# `StaffCatalogIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffCatalogIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffCatalogIT.java)

## Purpose

The staff catalog journey, its contract and its guards over real HTTP against a run-owned PostgreSQL schema (seven tests):

- create → unpriced refusal → Admin pricing (a repeated command is a no-op) → activation → review flag → cleared MRP → equipment deactivation, with exact stored decimals, ordered history that keeps its old rows, refused deletes (`23001`), no stock-like column, every text at its maximum length, and the same records after a restart;
- list filters, literal wildcard search, brand-only and generic-name-only matches, `401` without a token and the page-offset limit;
- create retries for Products and categories (`201`, `200` with the current record, `ID_CONFLICT`);
- category rename, deactivation with existing Products kept, and reactivation;
- twenty-five categories paged in case-insensitive name order, with bounds;
- extra fields, a list body and an oversized body change nothing, and captured output holds no names, prices or search text;
- prepared-statement bounds for Product pages, detail history, category listing and every mutation route.

Role checks for these routes are in `RouteAccessIT`; database constraints are in `CatalogMigrationIT`.
