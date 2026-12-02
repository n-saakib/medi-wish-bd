# `PublicSearchIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchIT.java)

## Purpose

Ticket 19 contract and security acceptance for `POST /api/products/search` (e2e test plan 8.1). Tags: `integration`, `contract`, `security`. Thirteen cases cover the exact page shape and headers, defaults, equal bodies for every caller, searched and unsearched fields, typo and short-query rules, best-match tiers (fuzzy scores read with SQL), category filter, price buckets and sorts at the edges with Discounts and a moved calendar, card prices equal to the price route (including Category vs Product Discounts, half-up rounding and an ignored Category FLAT Discount), pagination and caps, bounded `400 INVALID_REQUEST` errors that never echo input, literal wildcard and quote characters, and CSRF, CORS and other methods. Each case seeds its own Products under a random word.

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicSearchIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Written test-first on 2026-12-01 at `00accb4` with uncommitted test files; it compiles against today's code and is expected to fail until the Ticket 19 route and changeset `021` exist. See [Ticket 19 acceptance tests](../../../../../../ticket-19-e2e.md).
