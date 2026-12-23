# Ticket 19 E2E development contract

Test-first preparation on 2026-12-01 in `ticket-19-flexible-search`, at revision `00accb4` with uncommitted test files. These tests were written before any Ticket 19 production code, from the E2E test plan and the implementation plan (`.scratch/launch-reconciliation/ticket-drafts/19 - Find Products through flexible search as the Customer types/19-e2e-test-plan.md` and `19-implementation-plan.md` in the ignored planning folder; §4.0 API, the `search` messages, the header and results markup, TE). Until the feature exists every test except the skipped demo fails; that is the expected baseline, not a defect. Backend coverage is in [the backend report](../../backend/docs/ticket-19-e2e.md).

## Accepted behavior under test

- **API.** `POST /api/products/search` is anonymous, needs no CSRF token or cookie, and takes `{ q, categoryId, price, sort, page }` with only `q` required. It returns `200 { items, page, size, totalItems }` with `size` 24 and Ticket 17 public cards, and never echoes the query.
  - `q` is 2–100 characters after trimming, whitespace collapsing and lower-casing; control characters are rejected.
  - Name, brand, generic name and manufacturer match by substring and by one-letter typos (4+ characters); description matches by substring only (3+ characters). Dosage form, Sale Unit and category name are not searched.
  - Only active, priced Products appear; a Product in an inactive category is still found.
  - Best match: name prefix, then name/brand/generic contains, then manufacturer/description contains, then typo score; ties by `lower(name)`, then `id`.
  - Price buckets and price sorts use the current discounted price. `page` is 0–9; a page past the end is `200` with no items and the true total.
  - Every invalid body or field is `400 INVALID_REQUEST` with exactly `code`, `message`, `requestId`. An unknown category is `200` with no items.
- **Header box.** One `role="search"` form in the store header. Two or more typed characters show up to five suggestions and "See all results" after a 250 ms pause; a new input cancels the request in flight and a late older response never wins.
- **Results page.** `/search` keeps the URL exactly `/search`, with category, price and sort selects, a Previous/Next button pager, prompt, loading, empty and error states. A filter or new query returns to page 1; a reload keeps everything.
- **Privacy.** The search text exists only in the POST body and the `sessionStorage` entry `mediwish.search`: never in a URL, cookie, `localStorage`, history state, console line or API log. Signing out (or an expired session) clears that entry and the header box.

## Files

| File | Ids | Tags |
| --- | --- | --- |
| [searchSupport.ts](tests/browser/searchSupport.ts.md) and its [unit test](tests/catalogHelpers.test.ts.md) | Shared contract, guards, fixtures, locators | Unit project |
| [searchApi.spec.ts](tests/browser/searchApi.spec.ts.md) | E2E-19-01, 03, 05, 07 | `@t19 @t19-T5 @t19-api` |
| [searchPages.spec.ts](tests/browser/searchPages.spec.ts.md) | E2E-19-08…16 | `@t19 @t19-T5 @t19-ui` |
| [searchRegression.spec.ts](tests/browser/searchRegression.spec.ts.md) | E2E-19-17…22, 28 | `@t19 @t19-T6` plus per-test tags |
| [searchSmoke.spec.ts](tests/browser/searchSmoke.spec.ts.md) | E2E-19-23 | `@t19 @t19-T7 @t19-ui @smoke` |
| [searchA11y.spec.ts](tests/browser/searchA11y.spec.ts.md) | E2E-19-24, 25 | `@t19 @t19-T7 @t19-ui` |
| [searchResources.spec.ts](tests/browser/searchResources.spec.ts.md) | E2E-19-26 | `@t19 @t19-T7 @resources` plus `@t19-api` or `@t19-ui` per test |
| [searchDemo.spec.ts](tests/browser/searchDemo.spec.ts.md) | E2E-19-27 (skipped unless `MEDI_WISH_DEMO_DIR` is set) | `@t19 @t19-T8 @t19-demo` |
| [productSearch.integration.test.ts](tests/productSearch.integration.test.ts.md) | The real search client against the real API | Integration project (`browser.ps1 -Suite integration`) |

The harness [testApi.ts](tests/browser/testApi.ts.md) also refuses to start unless `pg_trgm` is installed in schema `public` of `medi_wish_test`; [its unit test](tests/testApi.test.ts.md) covers the refusal.

Cross-story tags:

| Tag | Tests |
| --- | --- |
| `@cross-03-19` | E2E-19-01 (third test) and 16 |
| `@cross-14-19` | E2E-19-18 |
| `@cross-15-19` | E2E-19-10 |
| `@cross-16-19` | E2E-19-05 and 10 |
| `@cross-17-19` | E2E-19-05 |

Each id is split into focused tests whose titles start with the id. 43 tests per browser project, 86 across `chrome` and `msedge`: `@t19-T5` 48, `@t19-T6` 22, `@t19-T7` 14, `@t19-T8` 2. On 2026-12-03 the API spec was cut to the cases the backend `PublicSearchIT` does not already prove (E2E-19-02, 04 and 06 and most of 03, 05 and 07 moved out as duplicates), and E2E-19-26 kept only its browser test; see [searchApi.spec.ts](tests/browser/searchApi.spec.ts.md) and [searchResources.spec.ts](tests/browser/searchResources.spec.ts.md).

## Targeting during development

From the worktree's `frontend`, with cluster 55433 running, `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`, `TEST_DB_ADMIN=postgres` and `PSQL` set, `pg_trgm` installed in `public`, a fresh jar and ports 18115, 3115 and 3116 free:

| Work in progress | Command |
| --- | --- |
| Helpers only | `npx vitest run --project unit tests/searchSupport.test.ts` |
| API half (backend done, pages not) | `npm run test:browser -- --project chrome --grep "@t19-api"` |
| Pages only | `npm run test:browser -- --project chrome --grep "@t19-ui"` |
| One behavior | `npm run test:browser -- --project chrome --grep "E2E-19-12"` |
| Plan task gates | `--grep "@t19-T5"`, `"@t19-T6"`, `"@t19-T7"` |
| Cross-story checks | `--grep "@cross-16-19"` and the other cross tags |
| Demo, alone | set `MEDI_WISH_DEMO_DIR`, then `--grep "@t19-demo"` |
| Whole story, both browsers | `npm run test:browser -- --grep "@t19"` |

`npx playwright test --list --grep "@t19"` shows the selection without running it. The plan's `browser.ps1` scripts wrap the same commands.

## Deliberate choices

- **Unique words.** Every query is a random 10-letter `word()`; short queries carry a category the test created, because the shared schema holds thousands of Products from other suites.
- **No sleeps.** Waits are on requests, responses, the `holdSearch` barrier or the Playwright clock. E2E-19-09 and the E2E-19-15 prompt test pause the page clock so one typed burst is one request; they resume the clock before waiting for animation frames, because a paused clock also holds `requestAnimationFrame`.
- **Positive controls.** A test that proves something is absent first makes one successful search (E2E-19-15's prompt test sends the 2-letter query after the 1-letter one).
- **Failures target one query (deviation from plan §6).** The helper's signature is `failSearch(page, times, q?)`: with `q` it fails only POSTs for that query, so a debounced partial query cannot use up the failure.
- **One input event where prefixes matter.** E2E-19-15's loading test and E2E-19-19 change the query with `fill`, so the text never passes through a 1-letter state (which clears the results) and no prefix request is sent between keys.
- **Markup query (deviation from plan §7.3).** E2E-19-20 test 2's markup query has a fresh word appended: the bare markup is also a substring of descriptions seeded by Ticket 17 and by the first test, which would defeat the empty state.
- **Staff-field check (correction found in T5).** E2E-19-01 scans the response text for staff-only field names, but `kind` is also a public discount key (`price.discount.kind`). The text scan skips `kind`, and the test instead checks that no card and no card price has a top-level `kind` key.
- **Keyboard sort.** The a11y fixture adds `${w} zz` at ৳10.00 to the 25 shared-price Products (26 matches, still two pages). It is last by best match and first by price, so E2E-19-24's arrow-key sort, done while the sort select has focus, visibly moves it to the first card.
- **Selects.** Selected options are compared by visible label (`selectedLabel`), because option values are not part of the contract.
- **SQL fixture.** Only E2E-19-26's 480 fillers are inserted by SQL into the run schema; the mark and category id are validated before the schema is read.

## Verification

2026-12-01, `00accb4` plus the uncommitted test files:

- `npm run typecheck` and `npm run lint`: clean.
- `npx vitest run tests/searchSupport.test.ts` (`VITEST_MAX_WORKERS=1`): 8 passed.
- `npx playwright test --list --grep "@t19"`: 116 tests in 7 files; `@t19-T5` 76, `@t19-T6` 20, `@t19-T7` 18, `@t19-T8` 2.
- `npx vitest run tests/searchSupport.test.ts tests/testApi.test.ts` (`VITEST_MAX_WORKERS=1`, `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`): 2 files, 72 tests passed (2026-12-01; 73 before the duplicate `pg_trgm` "outside public" case was dropped).
- **Not run:** the red browser run (plan §5 step 6), which needs the test cluster and the browser ports.

2026-12-03, `1df947b` plus the uncommitted review trim, cluster 55433, through the plan's `browser.ps1` (fresh jar, `VITEST_MAX_WORKERS=1`):

- `npx vitest run --project unit` (`TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`): 49 files, 1,222 tests passed; `npm run lint` and `npm run typecheck` clean.
- `browser.ps1 -Suite integration`: 10 files, 16 tests passed; the health probe reported liveness and readiness up.
- `browser.ps1 -Suite browser -Grep "@t19"`: 84 tests, 82 passed and 2 skipped (E2E-19-27 demo in each browser, as `MEDI_WISH_DEMO_DIR` was unset), 4.4 min.
- Afterwards no `mw_%` role or schema and no listener on 18115, 3115 or 3116 remained; the cluster was stopped.
