# `SearchCatalogFixtureTest.java`

Source: [`src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java)

## Purpose

Unit test for `SearchCatalogFixture`: unique probes that fill the catalog to 500, Medicine and Equipment field rules, the filler SQL (row count, no schema prefix, four parameters, no probe word), filler letters that cannot spell any relevance query, the word and typo helpers, and the page check rejecting a wrong size, an extra key and duplicate ids.

## Running it alone

```powershell
.\mvnw.cmd -o test "-Dtest=SearchCatalogFixtureTest" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written on 2026-12-01 at `00accb4` with uncommitted test files; the result of the run is recorded in [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
