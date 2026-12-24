# `CatalogVersionIT.java`

Ticket 20 T5 (I1 backend half) and T7 through the real staff API and PostgreSQL 18 (`DiscountTestApi`). Tag `integration`.

- **One bump per command:** Category, Product, Discount and image commands are three groups on one application. Each step names its command and expects a step of 0 or 1, read through `GET /api/catalog/version` before and after; failures, of a command's own assertions too, are collected. Creates, edits, pricing, activation, moves, Discount commands, uploads, alt text, reorder, replacement and removal add 1. Replays, identical updates, stale versions, invalid input, a Customer, anonymous, a Discount above the price and ending an ended Discount add 0. Alt text has no no-op check, so the same text at the current version adds 1. A change of Discount kind, and a `PUT` that clears an end date by omitting `endsOn` or sending null, are covered.
- **Restart safety:** the version view and the four public bodies are equal before and after a restart; a value set directly in the table is returned by the next read and the next command continues from it.
- **Contract:** the version route's exact keys, a UUID generation, a decimal-string version, today's `businessDate`, `no-store` and `X-Request-ID`; the four cached reads with and without `cv` return identical bodies and `Cache-Control`. The version read is one statement and `cv` adds no statement to any of the four reads (Q23, no latency claim).
- **Failed bump (U6, `recovery`):** with `UPDATE` on `catalog_version` revoked, a Product edit is `500 INTERNAL_ERROR` with the row, its history and the version unchanged; after the grant the same request succeeds.

The import bump is checked in `StaffCatalogImportIT`.

Also holds helpers used by other suites: `version`, `versionView`, `bumps`, a multipart `upload` with optional `altText`/`replaces`, `revoke`/`grant` (the catalog version update, to fail a bump), `row` (a Product as JSON) and `changes`.
