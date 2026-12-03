# `SearchCatalogFixtureTest.java`

Source: [`src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/SearchCatalogFixtureTest.java)

## Purpose

Unit test for the invariants the relevance ITs depend on: the filler SQL holds no probe word and its letters cannot spell any relevance query, so a filler row never joins or hides a relevance result; and `word()`/`typo()` produce ten allowed letters with exactly the fifth changed. The fixture's constant data and its assertion helper are not tested here; the ITs that use them fail if they are wrong.

## Running it alone

```powershell
.\mvnw.cmd -o test "-Dtest=SearchCatalogFixtureTest" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written on 2026-12-01 at `00accb4` with uncommitted test files; the result of the run is recorded in [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
