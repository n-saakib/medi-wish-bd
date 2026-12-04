# Ticket 20 E2E contract

The browser and API acceptance tests for Ticket 20 (cached catalog views stay fresh after staff edits), as implemented on branch `ticket-20-catalog-cache` over `70521c5`. They were written test-first from the e2e test plan and the implementation plan's contract (`.scratch/launch-reconciliation/ticket-drafts/20 - Keep cached catalog views fresh after staff edits/20-e2e-test-plan.md` and `20-implementation-plan.md` §3–4, in the ignored planning folder) and now pass against the implementation; every case below is a required check.

## Accepted behavior under test

- **Version read.** `GET /api/catalog/version` is anonymous and answers `200 {"generation", "version", "businessDate"}` with `Cache-Control: no-store`. `generation` is a lower-case UUID that identifies the database, `version` a decimal string, `businessDate` today's Dhaka date.
- **Bumps.** Each committed catalog change (Product, Category, pricing, Discount, image, applied import) increases `version` by exactly one, in the same transaction; replays, no-ops and refused commands change nothing. If the bump fails, the edit is rolled back.
- **Cached reads.** The site keys only the four public catalog reads (`/api/categories`, `/api/categories/{id}/products`, `/api/products/{id}`, `/api/discounted-products`) with `cv=generation.version.businessDate`, read once per document request from the API (each link prefetch of a Product card adds one, U7), never from the browser URL. The API ignores `cv`. Search, price, private and staff reads are never keyed; requests from the site carry no credentials.
- **Freshness.** The first load after a committed change shows it (U3). A new business date forces fresh reads with no write.
- **Failure.** If the version read fails, is malformed or takes over 2 s, the page renders current data uncached and the site writes one WARN, `catalog version unavailable; serving uncached` (E9). A malformed 200 for a cached read is retried once and never pinned (E8). When the whole API is down, the error page is shown, never cached catalog content.
- **Storage and privacy.** The fetch cache lives in memory only (U5): a restart starts empty and no file is written under `.next/cache/fetch-cache`. No document or private response is shareable; no log line exposes ids, names, `cv=`, `/api/` or `Bearer`.

## Files

| File | Ids | Tags |
| --- | --- | --- |
| [catalogCacheSupport.ts](tests/browser/catalogCacheSupport.ts.md) and its [unit test](tests/catalogCacheSupport.test.ts.md) | Version read, bump helper, header and log checks, counting adapter, cached site | Unit project |
| [catalogCacheApi.spec.ts](tests/browser/catalogCacheApi.spec.ts.md) | E2E-20-01…06 | `@t20 @t20-T5 @t20-api` |
| [catalogCachePages.spec.ts](tests/browser/catalogCachePages.spec.ts.md) | E2E-20-07…15 (in file order; cached site on port 3118) | `@t20 @t20-T5 @t20-ui` |
| [catalogCacheOutage.spec.ts](tests/browser/catalogCacheOutage.spec.ts.md) | E2E-20-16 (once per mode), 17, 18, 28, 29, 30 (in file order; port 3118) | `@t20 @t20-T6 @t20-ui @regression` |
| [catalogCacheRegression.spec.ts](tests/browser/catalogCacheRegression.spec.ts.md) | E2E-20-19 (three groups), 20…24 (in file order; 20, 21, 23, 24 on port 3118) | `@t20 @t20-T6 @regression @regression-r1-20` |
| [catalogCacheSmoke.spec.ts](tests/browser/catalogCacheSmoke.spec.ts.md) | E2E-20-25, 26 | `@t20 @t20-T7 @smoke @smoke-20` |
| [catalogCacheFreshness.spec.ts](tests/browser/catalogCacheFreshness.spec.ts.md) | E2E-20-27, 31 (in file order; 31 on port 3118) | `@t20 @t20-T7 @t20-measure` |

Cross-story tags: `@cross-14-20` (02, 06, 08, 28), `@cross-15-20` (03, 04, 13), `@cross-16-20` (03, 04, 10, 11, 12, 14), `@cross-17-20` (01, 02, 05, 07–10, 15), `@cross-18-20` (05, 07, 09, 11, 14), `@cross-19-20` (08, 09, 11), `@cross-21-20` (03, 04, 12).

35 tests per browser project (70 across `chrome` and `msedge`, 6 files).

Changed existing files: [testApi.ts](tests/browser/testApi.ts.md) (`cachedSitePort`/`cachedSiteUrl`; CORS also allows `http://127.0.0.1:3118`), [homeOffersSupport.ts](tests/browser/homeOffersSupport.ts.md) and [searchSupport.ts](tests/browser/searchSupport.ts.md) (bump the version after SQL writes; `resetOffers` always bumps), [homeOffersOutage.spec.ts](tests/browser/homeOffersOutage.spec.ts.md) (bumps after each adapter mode switch), [storefrontServer.ts](tests/browser/storefrontServer.ts.md) (`pid`, `outputMark`/`outputSince`, one run log file per start) and [storefrontPages.spec.ts](tests/browser/storefrontPages.spec.ts.md) (E2E-17-05 starts cold and polls for at least three reads: version, category list and Product), [discountApi.spec.ts](tests/browser/discountApi.spec.ts.md) and [discountDatabase.spec.ts](tests/browser/discountDatabase.spec.ts.md) (Ticket 16: `catalog_version` left out of the unrelated-table fingerprints and its exact delta asserted, +2 or +3; replays still fingerprint it). New unit test: [tests/nextConfig.test.ts](tests/nextConfig.test.ts.md) pins the memory-only fetch cache (`isrFlushToDisk: false`).

## Running the tests

From the worktree's `frontend`, with a PostgreSQL 18 test cluster running (55433 is UTF-8; on the WIN1252 cluster 55432 the pre-existing Bengali and other non-Latin-1 cases of Tickets 11, 12, 13, 15 and 22 fail at the database, see Verification), `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT` (55433 or 55432), `TEST_DB_ADMIN=postgres` and `PSQL` set in the same process, a fresh `backend\target\medi-wish.jar`, and ports 18115, 3115, 3116, 3117 and 3118 free. `npm run verify` also needs `TEST_DB_HOST` and `TEST_DB_PORT` set, because the existing `tests/addressSupport.test.ts` reaches the loopback guard.

| Scope | Command |
| --- | --- |
| Helpers only | `npx vitest run --project unit tests/catalogCacheSupport.test.ts` |
| Version read and bumps (no page needed) | `npm run test:browser -- --project=chrome --grep "@t20-api"` |
| One behavior | `npm run test:browser -- --project=chrome --grep "E2E-20-08"` |
| Cached pages | `npm run test:browser -- --project=chrome --grep "@t20-T5"` |
| Failure, privacy and regression | `--grep "@t20-T6"` (needs port 3118) |
| Smoke and measurements | `--grep "@t20-T7"` |
| Whole story, both browsers | `npm run test:browser -- --grep "@t20"` |
| Cross-story, R1 regression and smoke tags | `npm run test:browser -- --grep "@cross-\d+-20\|@regression-r1-20\|@smoke-20"` |

## Deliberate choices

- **Counting, not timing.** Caching is proven by the counting adapter: warm a page, a reload with no edit reads 0 more times, and the first reload after an edit reads once. `settleSite` waits for network idle and a 2 s window with no new adapter request before counting, so late reads (prefetch, metadata) are included.
- **Second site.** The cached pages run on a second `next start` (port 3118) whose server reads go through the adapter, while the browser still calls the real API. Sign-in on that site needs the CORS change in the test API.
- **SQL writes.** Tests that change catalog data with SQL bypass the API's bump, so they call `bumpCatalogVersion()` afterwards; otherwise the cached site would rightly keep serving the old key's data. It is a no-op on a schema without `catalog_version`.
- **Guards and measurements.** E2E-20-17, 19, 20 and 22 are privacy and no-leak guards (no shared caching of private data). E2E-20-27 and 31 are measurements; they record numbers and set no SLA.
- **Pinned counts.** E2E-20-29 asserts exactly three Product reads (metadata and page each: one miss or cached bad 200, plus one `no-store` retry). E2E-20-07, 14 and 15 count per document request in JavaScript-off contexts, or by exact path, because link prefetch adds reads (accepted U7).
- **Server-side keying claim.** E2E-20-21 ("only the four public reads are cache-keyed") checks the site's server reads seen by the adapter; browser-side price and search calls go straight to the API, so it says nothing about them.
- **Single process.** `next start` serves in the spawned process (`next/dist/cli/next-start.js` calls `startServer` in-process), so E2E-20-31 reads the site's memory from `pid`.

## Verification

**Final tree (T8).** 2026-12-05, `70521c5` plus the uncommitted Ticket 20 working tree (after the review rounds), cluster 55432 unless a row says 55433, run scripts in the main checkout's `.scratch/ticket-20-runs/`:

| Check | Command | Result |
| --- | --- | --- |
| Lint, typecheck, unit, build | `npm run verify` (`TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55432`) | exit 0; 59 files, **1459** unit tests passed (incl. `storefront.test.ts`, `catalogVersion.test.ts`, `catalogCacheSupport.test.ts`, `nextConfig.test.ts`) |
| Integration and probe | `npm run test:integration` and `npm run probe` against the real jar (`MEDI_WISH_API_URL=http://127.0.0.1:18115`) | 12 files, **20** passed; `{"liveness":"up","readiness":"up"}` |
| Story | `npm run test:browser -- --grep "@t20"` (Chrome and Edge) | **70/70** passed, 16.6 min |
| Cross-story, R1, smoke | `npm run test:browser -- --grep "@cross-\d+-20\|@regression-r1-20\|@smoke-20"` | **52/52** passed (26 per browser), 11.7 min |
| Full suite, UTF-8 cluster 55433 | `npm run test:browser` (Chrome and Edge), 03:55–04:52 +06:00 | 1518: **1506 passed**, 0 failed, 12 skipped (opt-in demos), 0 flaky, 56.8 min; all 70 `@t20` passed |

On the WIN1252 cluster 55432 the same full suite had 1478 passed and 28 failed: 14 pre-existing cases per browser (Tickets 11, 12, 13, 15, 21/22) that write Bengali, supplementary or full-width text, which WIN1252 cannot store. That was an environment block; every one of those cases passed on both browsers in the 55433 rerun above. No port collision. Details: Ticket 20 evidence file `2026-12-05-t8.md`.

**History: test-first red run.** 2026-12-04, `70521c5` plus the test files only: `npm run verify` 57 files, 1389 unit tests; Chrome `@t20` 28 red for the expected reason (no version read, a no-edit reload read again, no `cv`, no E9 WARN) and 7 green guards or measurements (E2E-20-17, 19 ×3, 20, 22, 27). Evidence file `2026-12-04-e2e-red.md`.

The spec files run in file order with `mode: 'default'`, not Playwright `serial`, so one failing case does not skip the rest.
