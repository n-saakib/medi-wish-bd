# Ticket 20 backend acceptance tests

Integration tests for the catalog version that keys the storefront's cached catalog reads: `GET /api/catalog/version`, the version bump in every catalog command, and the four public reads with a `cv` parameter. They run through real HTTP and PostgreSQL 18 on a temporary role and schema of `medi_wish_test`. The class pages hold the details; the browser tests are on the frontend [Ticket 20 page](../../frontend/docs/ticket-20-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`ChangelogMigrationIT`](src/test/java/bd/mediwish/migration/ChangelogMigrationIT.java.md) | `integration`, `migration` | Changeset `022-catalog-version` on a fresh install and in the step-by-step upgrade: one row, generation set, version 0, a second row refused by `ck_catalog_version_singleton`. |
| [`CatalogVersionIT`](src/test/java/bd/mediwish/catalog/CatalogVersionIT.java.md) | `integration` | T5 (I1 backend half): each writing Product, Category, Discount, image and import command +1; no-ops, replays and rejected commands +0; an import of N rows +1, an all-UNCHANGED import +0; restart safety; version route contract; the four reads are identical with and without `cv`. |
| [`CatalogVersionFailureIT`](src/test/java/bd/mediwish/catalog/CatalogVersionFailureIT.java.md) | `integration`, `recovery` | U6: with `UPDATE` on `catalog_version` revoked, a staff edit, an image upload and a one-row import are each `500 INTERNAL_ERROR` with nothing committed (the upload's stored object removed); after the grant the same retry succeeds and bumps by 1. |
| [`CatalogVersionMidnightIT`](src/test/java/bd/mediwish/catalog/CatalogVersionMidnightIT.java.md) | `integration` | Crossing Dhaka midnight changes `businessDate` without a bump and starts tomorrow's Discount in `/api/discounted-products`. |
| [`ConcurrentCatalogVersionIT`](src/test/java/bd/mediwish/catalog/ConcurrentCatalogVersionIT.java.md) | `integration`, `recovery` | V-8: an import paused after its first write (held lock on its later create row's Category) lets an outside edit return 200 and +1 while it waits, then applies for +2 in total; stale twins 200 + 409, +1; identical twins 200 + 200, +1; identical alt-text twins 200 + 409, +1. |
| [`CatalogQueryCountIT`](src/test/java/bd/mediwish/catalog/CatalogQueryCountIT.java.md) | `integration` | T7: statement counts for the version read and the four reads on the ~500-Product fixture; `cv` adds no query. |

Run them inside a temporary-role script (implementation plan §2.4), for example:

```powershell
.\mvnw.cmd -o verify "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=CatalogVersion*IT,ConcurrentCatalogVersionIT,CatalogQueryCountIT"
```

Verification on 2026-12-05, `70521c5` plus the uncommitted Ticket 20 working tree, cluster 55432 with a throwaway role: `.\mvnw.cmd -o verify` with `-Dtest=CatalogVersionTest,CatalogVersionControllerTest,CatalogSecurityTest,DiscountSecurityTest,ProductServiceTest,CategoryServiceTest,DiscountServiceTest,ProductImageServiceTest,RequestCorrelationFilterTest` and `-Dit.test=CatalogVersion*IT,ConcurrentCatalogVersionIT,CatalogQueryCountIT,DiscountRegressionIT,ConcurrentCatalogIT` passed 101 unit tests and 28 integration tests, including all 17 Ticket 20 integration tests above (Migration 2, Version 6, Failure 3, Midnight 1, Concurrent 4, Query count 1); no failures or skips. Recorded statement counts: version 1, categories 1, Category page 5, details 3, discounted Products 3. A mutation check (bump inside `markChanged()` instead of before commit) failed the paused-import case with the outside edit returning `500 INTERNAL_ERROR`, then was reverted. Logs: main-checkout `.scratch/ticket-20-runs/review4-focused.log` and `review4-mutation-immediate-bump.log`.

Full cumulative `.\mvnw.cmd -o verify` on the final tree (2026-12-05, `70521c5` plus the uncommitted Ticket 20 working tree, after the review rounds; UTF-8 cluster 55433, throwaway role; 03:44–03:55 +06:00, 10:21 min): **1,285 unit tests passed** (0 failures, 0 skips); **468 integration tests: 467 passed, 0 failed, 1 skipped**, including all Ticket 20 integration tests above and the Unicode cases `CatalogExchangeRoundTripIT`, `ProductImagesIT`, `PublicSearchRegressionIT`, `AddressBookUnicodeIT` and `AdminProfileUnicodeIT`. The skip is the pre-existing `DependencyCompatibilityIT` (outside `-Pcompatibility`). Log: main-checkout `.scratch/ticket-20-runs/t8-utf8-backend-verify.log`.

An earlier full run on the WIN1252 cluster 55432 (same tree, 11:14 min) had 1,285 unit and 467 integration tests with 3 failures, all an environment block: those three Unicode ITs write Bengali or full-width text that WIN1252 cannot store. The 55433 rerun above closes that block. Log: `t8-backend-verify.log`.
