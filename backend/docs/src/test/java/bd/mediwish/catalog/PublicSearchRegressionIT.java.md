# `PublicSearchRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchRegressionIT.java)

## Purpose

Ticket 19 regression and privacy acceptance (e2e test plan 8.3). Tags: `integration`, `regression`, `security`. Inactive and unpriced Products never appear; staff edits, including an ended Discount, show on the next search and in its price bucket; captured logs, `200` bodies and error bodies omit every searched text (positive control: the `HTTP response status=` log line); markup and Unicode are data; 8 searchers overlap 1 price writer without sleeps and every card stays consistent.

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicSearchRegressionIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written test-first on 2026-12-01 at `00accb4` with uncommitted test files; it compiles against today's code and is expected to fail until the Ticket 19 route and changeset `021` exist. See [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
