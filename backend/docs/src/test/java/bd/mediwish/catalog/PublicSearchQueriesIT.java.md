# `PublicSearchQueriesIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchQueriesIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchQueriesIT.java)

## Purpose

Ticket 19 query cost, payload and short-query timings (e2e test plan 8.4). Tag: `integration`. A 1-card and a 24-card search (image and Discount on every card) each prepare 5 statements; buckets, sorts and no category cost the same, and an empty page no more. Counts print as `T19 SQL counts:`. A 24-card page of maximum-length fields stays under 262,144 bytes; ten short queries are timed and printed by position and length only, each under 5 s (a hang guard, not a latency target).

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicSearchQueriesIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written test-first on 2026-12-01 at `00accb4` with uncommitted test files; it compiles against today's code and is expected to fail until the Ticket 19 route and changeset `021` exist. See [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
