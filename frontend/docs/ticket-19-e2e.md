# Ticket 19 E2E development contract

Test-first preparation on 2026-12-01 in `ticket-19-flexible-search`, at revision `00accb4` with uncommitted test files. These tests were written before any Ticket 19 production code, from the E2E test plan and the implementation plan (`.scratch/launch-reconciliation/ticket-drafts/19 - Find Products through flexible search as the Customer types/19-e2e-test-plan.md` and `19-implementation-plan.md` in the ignored planning folder; §4.0 API, the `search` messages, the header and results markup, TE). They were written to fail until the feature existed, as the expected baseline; Ticket 71 later merged the browser specs into `search.spec.ts`. Backend coverage is in [the backend report](../../backend/docs/ticket-19-e2e.md).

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

The helpers are [`searchSupport.ts`](tests/browser/searchSupport.ts.md) (shared contract, guards, fixtures, locators). Ticket 71 merged the search browser specs into [`search.spec.ts`](tests/browser/search.spec.ts.md) and removed the demo. Every case carries `@t19` and `@t19-ui`.

| Case (`search.spec.ts`) | Tags | Projects |
| --- | --- | --- |
| E2E-19-08, 10, 23: header suggestions, opening a Product or `/search` | `@t19-T5`, `@t19-T7`, `@smoke`, `@cross-15-19`, `@cross-16-19` | both |
| E2E-19-11 to 14: results, filters, sort, pages and reload | `@t19-T5` | both |
| E2E-19-19: search text stays private | `@t19-T6`, `@regression`, `@security` | both |
| E2E-19-28, 16: signed-in search; sign-out forgets it | `@t19-T5`, `@t19-T6`, `@security`, `@cross-03-19` | both |
| E2E-19-22, 24: keyboard | `@t19-T6`, `@t19-T7` | both |
| E2E-19-24, 25: 375 and 1280 px layout | `@t19-T7` | both |
| E2E-19-20: markup stays text | `@t19-T6`, `@security` | Chrome |

The API rules, matching, ranking and resource limits are proved by backend tests, and page states by component tests.

The fixture-free check of the real search client against the real API is in [`catalog.integration.test.ts`](tests/catalog.integration.test.ts.md) (Integration project, `browser.ps1 -Suite integration`). The harness [testApi.ts](tests/browser/testApi.ts.md) also refuses to start unless `pg_trgm` is installed in schema `public` of `medi_wish_test`; [its unit test](tests/testApi.test.ts.md) covers the refusal.

## Targeting during development

From the worktree's `frontend`, with cluster 55433 running, `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`, `TEST_DB_ADMIN=postgres` and `PSQL` set, `pg_trgm` installed in `public`, a fresh jar and ports 18115, 3115 and 3116 free:

| Work in progress | Command |
| --- | --- |
| Pages only | `npm run test:browser -- --project chrome --grep "@t19-ui"` |
| One behavior | `npm run test:browser -- --project chrome --grep "E2E-19-12"` |
| Plan task gates | `--grep "@t19-T5"`, `"@t19-T6"`, `"@t19-T7"` |
| Cross-story checks | `--grep "@cross-16-19"` and the other cross tags |
| Whole story, both browsers | `npm run test:browser -- --grep "@t19"` |

`npx playwright test --list --grep "@t19"` shows the selection without running it. The plan's `browser.ps1` scripts wrap the same commands.

## Deliberate choices

- **Unique words.** Every query is a random 10-letter `word()`; short queries carry a category the test created, because the shared schema holds thousands of Products from other suites.
- **No sleeps.** Waits are on requests and responses.
- **Positive controls.** A test that proves something is absent first makes one successful search.
- **Failures target one query (deviation from plan §6).** The helper's signature is `failSearch(page, times, q?)`: with `q` it fails only POSTs for that query, so a debounced partial query cannot use up the failure.
- **One input event where prefixes matter.** E2E-19-19 changes the query with `fill`, so the text never passes through a 1-letter state (which clears the results) and no prefix request is sent between keys.
- **Markup query (deviation from plan §7.3).** E2E-19-20's markup query has a fresh word appended: the bare markup is also a substring of descriptions seeded by other cases, which would defeat the empty state.
- **Keyboard sort.** The keyboard fixture adds `${w} zz` at ৳10.00 to the 25 shared-price Products (26 matches, still two pages). It is last by best match and first by price, so E2E-19-24's arrow-key sort, done while the sort select has focus, visibly moves it to the first card.
- **Selects.** Selected options are compared by visible label (`selectedLabel`), because option values are not part of the contract.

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
