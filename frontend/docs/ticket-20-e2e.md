# Ticket 20 E2E contract

The browser and API acceptance tests for Ticket 20 (cached catalog views stay fresh after staff edits), as implemented on branch `ticket-20-catalog-cache` over `70521c5`. They were written test-first from the e2e test plan and the implementation plan's contract (`.scratch/launch-reconciliation/ticket-drafts/20 - Keep cached catalog views fresh after staff edits/20-e2e-test-plan.md` and `20-implementation-plan.md` §3–4, in the ignored planning folder) and now pass against the implementation; every case below is a required check.

## Accepted behavior under test

- **Version read.** `GET /api/catalog/version` is anonymous and answers `200 {"generation", "version", "businessDate"}` with `Cache-Control: no-store`. `generation` is a lower-case UUID that identifies the database, `version` a decimal string, `businessDate` today's Dhaka date.
- **Bumps.** Each committed catalog change (Product, Category, pricing, Discount, image, applied import) increases `version` by exactly one, in the same transaction; replays, no-ops and refused commands change nothing. If the bump fails, the edit is rolled back.
- **Cached reads.** The site keys only the five public catalog reads (`/api/categories`, `/api/categories/{id}/products`, `/api/products/{id}`, `/api/discounted-products`, and `/api/most-sold-products`, added by Ticket 49) with `cv=generation.version.businessDate`, read once per document request from the API (each link prefetch of a Product card adds one, U7), never from the browser URL. The API ignores `cv`. Search, price, private and staff reads are never keyed; requests from the site carry no credentials.
- **Freshness.** The first load after a committed change shows it (U3). A new business date forces fresh reads with no write.
- **Failure.** If the version read fails, is malformed or takes over 2 s, the page renders current data uncached and the site writes one WARN, `catalog version unavailable; serving uncached` (E9). A malformed 200 for a cached read is retried once and never pinned (E8). When the whole API is down, the error page is shown, never cached catalog content.
- **Storage and privacy.** The fetch cache lives in memory only (U5): a restart starts empty and no file is written under `.next/cache/fetch-cache`. No document or private response is shareable; no log line exposes ids, names, `cv=`, `/api/` or `Bearer`.

## Files

The helpers are [`catalogCacheSupport.ts`](tests/browser/catalogCacheSupport.ts.md) (version read, bump helper, header and log checks, counting adapter, cached site), unit-tested by [`catalogHelpers.test.ts`](tests/catalogHelpers.test.ts.md). Ticket 71 merged the cache browser specs into [`catalogCache.spec.ts`](tests/browser/catalogCache.spec.ts.md). Every case carries `@t20` and runs on Chrome only; the cached site uses port 3118.

| Case (`catalogCache.spec.ts`) | Tags (plus `@t20`) | Cross-story (`@cross-NN-20`) |
| --- | --- | --- |
| E2E-20-07: cached reads, one version read per document request | `@t20-T5`, `@t20-ui` | 17, 18 |
| E2E-20-08, 13, 25: Product and image edits show on the next load | `@t20-T5`, `@t20-T7`, `@t20-ui`, `@smoke`, `@smoke-20` | 14, 15, 17, 19 |
| E2E-20-09: deactivated and reactivated Product | `@t20-T5`, `@t20-ui` | 14, 18, 19 |
| E2E-20-10: Category rename and deactivation | `@t20-T5`, `@t20-ui` | 16, 17 |
| E2E-20-11, 12, 14: Discounts, import and a new business date | `@t20-T5`, `@t20-ui` | 16, 18, 19, 21 |
| E2E-20-15: client-side navigation after an edit | `@t20-T5`, `@t20-ui` | 17 |
| E2E-20-05, 23: a browser `cv` cannot poison the cache | `@t20-T5`, `@t20-T6`, `@t20-api`, `@regression`, `@regression-r1-20` | 17, 18 |
| E2E-20-19, 20, 21: privacy and keyed reads | `@t20-T6`, `@regression`, `@regression-r1-20` | — |
| E2E-20-16, 24: failed version read | `@t20-T6`, `@t20-ui`, `@regression`, `@regression-r1-20` | — |
| E2E-20-17, 18, 29: API outage, restart and malformed answer | `@t20-T6`, `@t20-ui`, `@regression` | — |

The version and bump rules (E2E-20-01 to 04, 06, 26 and 28) and other removed cases are proved by backend, unit and component tests.

Changed existing files at the time (Ticket 71 later removed or merged the specs named here): [testApi.ts](tests/browser/testApi.ts.md) (`cachedSitePort`/`cachedSiteUrl`; CORS also allows `http://127.0.0.1:3118`), [homeOffersSupport.ts](tests/browser/homeOffersSupport.ts.md) and [searchSupport.ts](tests/browser/searchSupport.ts.md) (bump the version after SQL writes; `resetOffers` always bumps), `homeOffersOutage.spec.ts` (bumps after each adapter mode switch), [storefrontServer.ts](tests/browser/storefrontServer.ts.md) (`pid`, `outputMark`/`outputSince`, one run log file per start) and `storefrontPages.spec.ts` (E2E-17-05 starts cold and polls for at least three reads: version, category list and Product), `discountApi.spec.ts` and `discountDatabase.spec.ts` (Ticket 16: `catalog_version` left out of the unrelated-table fingerprints and its exact delta asserted, +2 or +3; replays still fingerprint it). New unit test: [tests/nextConfig.test.ts](tests/nextConfig.test.ts.md) pins the memory-only fetch cache (`isrFlushToDisk: false`).

## Running the tests

From the worktree's `frontend`, with a PostgreSQL 18 test cluster running (55433 is UTF-8; on the WIN1252 cluster 55432 the pre-existing Bengali and other non-Latin-1 cases of Tickets 11, 12, 13, 15 and 22 fail at the database, see Verification), `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT` (55433 or 55432), `TEST_DB_ADMIN=postgres` and `PSQL` set in the same process, a fresh `backend\target\medi-wish.jar`, and ports 18115, 3115, 3116, 3117 and 3118 free.

| Scope | Command |
| --- | --- |
| Helpers only | `npx vitest run --project unit tests/catalogHelpers.test.ts` |
| Browser `cv` checks | `npm run test:browser -- --project=chrome --grep "@t20-api"` |
| One behavior | `npm run test:browser -- --project=chrome --grep "E2E-20-08"` |
| Cached pages | `npm run test:browser -- --project=chrome --grep "@t20-T5"` |
| Failure, privacy and regression | `--grep "@t20-T6"` (needs port 3118) |
| Smoke | `--grep "@smoke-20"` |
| Whole story (Chrome only) | `npm run test:browser -- --grep "@t20"` |
| Cross-story, R1 regression and smoke tags | `npm run test:browser -- --grep "@cross-\d+-20\|@regression-r1-20\|@smoke-20"` |

## Deliberate choices

- **Counting, not timing.** Caching is proven by the counting adapter: warm a page, a reload with no edit reads 0 more times, and the first reload after an edit reads once. `settleSite` waits for network idle and a 2 s window with no new adapter request before counting, so late reads (prefetch, metadata) are included.
- **Second site.** The cached pages run on a second `next start` (port 3118) whose server reads go through the adapter, while the browser still calls the real API. Sign-in on that site needs the CORS change in the test API.
- **SQL writes.** Tests that change catalog data with SQL bypass the API's bump, so they call `bumpCatalogVersion()` afterwards; otherwise the cached site would rightly keep serving the old key's data. It is a no-op on a schema without `catalog_version`.
- **Guards.** E2E-20-17 and 19 to 21 are privacy and no-leak guards (no shared caching of private data).
- **Pinned counts.** E2E-20-29 asserts exactly three Product reads (metadata and page each: one miss or cached bad 200, plus one `no-store` retry). E2E-20-07, 14 and 15 count per document request in JavaScript-off contexts, or by exact path, because link prefetch adds reads (accepted U7).
- **Server-side keying claim.** E2E-20-21 ("only the five public reads are keyed") checks the site's server reads seen by the adapter; browser-side price and search calls go straight to the API, so it says nothing about them.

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

The spec runs in file order with `mode: 'default'`, not Playwright `serial`, so one failing case does not skip the rest.
