# `PublicSearchRelevanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java)

## Purpose

Ticket 19 relevance on the 500-Product synthetic catalog (e2e test plan 8.2). Tag: `integration`. Exact, prefix, typo, brand, generic and manufacturer queries find the expected probes in their tier order, an unrelated query finds nothing, and for every query each expected probe is found with no filler row above it. The end-of-word typo `seclu` replaces `seklo`, which scores 0.333, below the 0.45 threshold. Every query carries the catalog's category.

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicSearchRelevanceIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written test-first on 2026-12-01 at `00accb4` with uncommitted test files; it compiles against today's code and is expected to fail until the Ticket 19 route and changeset `021` exist. See [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
