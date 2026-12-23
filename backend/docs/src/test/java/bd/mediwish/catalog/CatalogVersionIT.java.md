# `CatalogVersionIT.java`

Ticket 20 T5 (I1 backend half) through the real staff API and PostgreSQL 18. Each command's version change is read through `GET /api/catalog/version` before and after:

- Category create, rename, Product create, pricing, catalog edit, activation, Category move and deactivation: +1 each. A create replay with the same id, an identical update, identical pricing, a stale version (`409 STALE_UPDATE`), invalid input (`400 INVALID_REQUEST`), a Customer (`403`) and anonymous (`401`): +0.
- Discount create, update and end: +1 each; create replay, identical update, stale version, `DISCOUNT_EXCEEDS_PRICE` and ending an ended Discount: +0.
- Image upload, second upload, alt text (twice: alt text has no no-op check, so the same text with the current version bumps again), reorder, replace and remove: +1 each; upload replay, stale alt text and reorder to the same order: +0.
- Restart safety: the version and generation survive an API restart, a value set directly in the table is returned by the next read, and the next command continues from it.
- Contract: the version route's exact keys, a lower-case UUID generation, a decimal-string version, today's `businessDate`, `no-store`, `X-Request-ID`, no cookie; the four cached reads with and without `cv` return identical bodies and `Cache-Control`.

The import bump is checked in `StaffCatalogImportIT`.

Also holds helpers used by other suites: `version`, `versionView`, `bumps`, a multipart `upload` with optional `altText`/`replaces`, `revoke`/`grant` (the catalog version update, to fail a bump), `row` (a Product as JSON) and `changes`. Tag `integration`.
