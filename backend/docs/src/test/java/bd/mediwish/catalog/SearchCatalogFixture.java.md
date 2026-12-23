# `SearchCatalogFixture.java`

Source: [`src/test/java/bd/mediwish/catalog/SearchCatalogFixture.java`](../../../../../../../src/test/java/bd/mediwish/catalog/SearchCatalogFixture.java)

## Purpose

Ticket 19 test helper. Holds the search route, the page-shape check (`assertSearchPage`), the request body builder, random 10-letter words without `q`, `x` or `z`, the 5th-letter typo helper and `seedCatalog`: one category, 12 named probes through the staff API and 488 filler Products by one SQL insert into the run schema, 500 active Products in all. Filler words use only the letters g–v, so they hold no probe word or relevance query. `seedCatalog` returns the category and probe ids.

## Running it alone

```powershell
# Used by the Ticket 19 ITs; its unit test is IntegrationHelperGuardTest.
```

## Verification

Written on 2026-12-01 at `00accb4` with uncommitted test files. See [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
