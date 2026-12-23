# Ticket 19 backend acceptance tests

These tests were written test-first on 2026-12-01 in `ticket-19-flexible-search`, at revision `00accb4` with uncommitted test files. They exercise the public typo-tolerant search `POST /api/products/search` through real HTTP, PostgreSQL and the guarded `medi_wish_test` harness, plus changeset `021-search-trigram-extension`. Before the route and changeset exist, every API case fails on its first search (`401`/`403` instead of `200`) and every migration case fails because `021` is missing. The sources are the Ticket 19 e2e test plan section 8 and the implementation plan sections 3 (decisions) and 4.0 (contract).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| `PublicSearchIT` | `integration`, `contract`, `security` | 13 cases: shape, headers, fields, tiers, filters, sorts, prices, pages, errors, CORS |
| `PublicSearchRelevanceIT` | `integration` | 4 cases on the 500-Product synthetic catalog |
| `PublicSearchRegressionIT` | `integration`, `regression`, `security` | 5 cases: visibility, freshness, log privacy, markup, overlap |
| `PublicSearchQueriesIT` | `integration` | 2 cases: statement counts, payload size, short-query timings |
| `SearchMigrationIT` | `integration`, `migration` | 3 cases: empty, occupied and repeated migration |
| `SearchCatalogFixtureTest` | unit | filler rows cannot match a relevance query; word and typo helpers |

**`PublicSearchIT`**
- The page is exactly `{items, page, size: 24, totalItems}`; cards equal the Ticket 17 category-page cards and every `price` equals the price route. Responses carry `no-store`, `X-Request-ID`, no cookie and never echo the query. Omitted fields equal their defaults (`categoryId: null`, `ANY`, `BEST_MATCH`, page 0).
- Anonymous, Admin, Customer and `Bearer invalid` callers get equal bodies.
- Name, brand, generic, manufacturer and description are searched; dosage form, Sale Unit and category name are not. Case and spacing do not change results.
- Queries of 2 or more characters match name, brand, generic and manufacturer substrings; description is searched only from 3 characters; typo (trigram) matching only from 4 characters (plan P6).
- Best match orders by tier (name prefix; name, brand or generic contains; manufacturer or description contains; fuzzy by score), then `lower(name)`, then id. Fuzzy scores are read with SQL `word_similarity`, never guessed.
- Category filter, unknown category (0 items) and products of an inactive category (still found).
- Price buckets and sorts use the current discounted price at the edges 99.99/100.00/500.00/500.01, the greater of a Category and a Product Discount, half-up rounding (1 % of 100.50 saves 1.01), a Category FLAT Discount not below the price being ignored, and a Discount starting tomorrow (moved calendar); every card equals the price route.
- Pages 0–9, `400 INVALID_REQUEST` for page 10, -1, queries of 0–1 or 101 characters, malformed JSON, wrong types, control characters and bodies over 16 KiB; no error echoes its input.
- `%`, `_` and `\` match literally; quoted SQL is data. No CSRF token is needed; the local frontend origin passes CORS; other methods never return results.

**`PublicSearchRelevanceIT`** seeds 12 named probes through the staff API and 488 filler Products by one SQL insert (`SearchCatalogFixture.seedCatalog`). Exact, prefix, typo (`nappa`, `paracetmol`, `thermomter`, `seclu`; `seklo` scores 0.333, below the 0.45 threshold), brand, generic and manufacturer queries find the expected probes, in their tier order, and for every query each expected probe is found with no filler row above it. Every query carries the catalog's category.

**`PublicSearchRegressionIT`**
- Inactive and unpriced Products never appear in any bucket or sort; reactivation shows them on the next search.
- Renames, Sale Unit, price and Discount changes show on the next search; after a Discount ends, the bucket follows the undiscounted price.
- Captured logs, `200` bodies and error bodies omit every searched text; the positive control is the `HTTP response status=` line.
- Markup in names comes back byte-equal; Bengali and accented queries are accepted.
- 8 searchers and 1 price writer overlap without sleeps; every card satisfies `price + saving = sellingPrice` and the final card equals the database and price route.

**`PublicSearchQueriesIT`** checks 5 prepared statements for a 1-card and a 24-card page (images and Discounts on every card), the same for a bucket, each sort and no category, and no more for an empty page; counts print as `T19 SQL counts:`. A 24-card page of maximum-length fields stays under 262,144 bytes; ten short queries are timed and printed as `T19 payload bytes: ... short query millis:` by position and length only, each under 5 s (a hang guard, not a latency target).

**`SearchMigrationIT`** migrates an empty schema (one `021` row with `exectype MARK_RAN`, `pg_trgm` in `public`, no `word_similarity` in the run schema, `word_similarity` callable), upgrades an occupied `020` schema with identical tables, columns, indexes, constraints, functions and rows, and re-runs the changelog without change.

Shared helpers live in `SearchCatalogFixture` (route, page check, body builder, random 10-letter words without `q`, `x` or `z`, the typo helper and the relevance catalog). Short queries always carry a category this run created.

## Targeting during development

Through the plan's `backend.ps1` (which sets the guarded `TEST_DB_*` role on a test cluster), or directly from `backend` in a process that already has those values:

```powershell
.\mvnw.cmd -o -q -DskipTests test-compile
.\mvnw.cmd -o test "-Dtest=SearchCatalogFixtureTest" "-Dsurefire.failIfNoSpecifiedTests=false"
.\mvnw.cmd -o verify "-Dit.test=PublicSearch*IT,SearchMigrationIT" -Dtest=NONE "-Dsurefire.failIfNoSpecifiedTests=false"
```

Never use port 5432 or `medi_wish_dev`, and never run `mvnw clean` in the main checkout.

## Verification

2026-12-03 at `1df947b` plus the uncommitted review trim, JDK 25.0.4.1, cluster 55433: `backend.ps1 -Label t19-review-it -MavenArgs '-o verify -Dit.test=PublicSearch*IT,SearchMigrationIT -Dtest=NONE -Dsurefire.failIfNoSpecifiedTests=false'` ran 27 tests (`PublicSearchIT` 13, `PublicSearchQueriesIT` 2, `PublicSearchRegressionIT` 5, `PublicSearchRelevanceIT` 4, `SearchMigrationIT` 3) with 0 failures, errors or skips, and dropped its role and schema. The focused unit run `-Dtest=PublicSearch*Test,SearchCatalogFixtureTest,TestDatabaseGuardTest,CatalogSecurityTest` passed 40 tests.

2026-12-01 at `00accb4` plus uncommitted test files, JDK 25.0.4.1: `.\mvnw.cmd -o -q -DskipTests test-compile` exited 0, and `.\mvnw.cmd -o test "-Dtest=SearchCatalogFixtureTest" "-Dsurefire.failIfNoSpecifiedTests=false"` ran 6 tests with 0 failures, errors or skips. The integration tests were not run by this step.

### Red run

2026-12-01, revision `00accb4` plus the uncommitted test-first files, cluster 55433: `backend.ps1 -Label te-red-it -MavenArgs '-o verify -Dit.test=PublicSearch*IT,SearchMigrationIT -Dtest=NONE -Dsurefire.failIfNoSpecifiedTests=false'`. Result: 27 run, 27 failed, 0 errors. The 24 API cases were rejected by the security chain before any search (first failing check: the denied `POST` sets an `XSRF-TOKEN` cookie and the status is not `200`); the 3 `SearchMigrationIT` cases fail on "changeset 021 is in the changelog". The script dropped the per-run role and schema. This run preceded the review corrections of the same day (`seclu`, the near-end typo, ordered relevance lists, extra price and privacy checks); those were compiled, not re-run.

Ticket 67 moved tests named above: `SearchCatalogFixtureTest` into `IntegrationHelperGuardTest`.
