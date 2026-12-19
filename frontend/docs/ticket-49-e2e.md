# Ticket 49 frontend tests

Show the Most Sold ranking: the homepage `section#most-sold` (public `GET /api/most-sold-products`) and the staff card on `/staff/reports` (`GET /api/staff/most-sold`). Worktree `worktrees\ticket-49-most-sold`, branch `ticket-49-most-sold`. **Status: the tests were written test-first on 2026-12-19 and the frontend production modules were added the same day (see the record below). Playwright and the integration project ran on 2026-12-20 (see the record below).** All changes are uncommitted.

**Authority.** Case content, ids, tags and commands are owned by the ticket's `49-e2e-test-plan.md`; behavior, copy and names by `49-implementation-plan.md` (both in `.scratch/launch-reconciliation/ticket-drafts/`, folder of Ticket 49). The backend tests are documented under the backend docs.

## Cases and specs

| Case | Spec | Tags (all also `@t49`) | Proves |
| --- | --- | --- | --- |
| E2E-49-40, 41, 44, 49, 50 | [`mostSoldPages.spec.ts`](tests/browser/mostSoldPages.spec.ts.md) | `@t49-T5` | ranked homepage row, Order lifecycle, staff access and privacy, cached homepage after a run, card states |
| E2E-49-42 | [`mostSoldOutage.spec.ts`](tests/browser/mostSoldOutage.spec.ts.md) | `@t49-T6 @regression` | read failures leave no row and no error text |
| E2E-49-43, 45, 46 | [`mostSoldRegression.spec.ts`](tests/browser/mostSoldRegression.spec.ts.md) | `@t49-T6` | inactive Product, failed run keeps the last good list, no extra reads |
| E2E-49-47 | [`mostSoldSmoke.spec.ts`](tests/browser/mostSoldSmoke.spec.ts.md) | `@t49-T7 @smoke` | smoke (Sanity) |
| E2E-49-48 | [`mostSoldA11y.spec.ts`](tests/browser/mostSoldA11y.spec.ts.md) | `@t49-T7 @a11y @compat` | labels, order, focus, targets, layouts, 200 % text, card headers |
| E2E-49-60 | [`mostSoldDemo.spec.ts`](tests/browser/mostSoldDemo.spec.ts.md) | `@t49-T8` | demonstration; skipped without `MEDI_WISH_DEMO_DIR` |
| E2E-49-30, 31 | [`mostSold.integration.test.ts`](tests/mostSold.integration.test.ts.md) | Vitest `integration` | refusals, packaged contract through the real loaders |
| U-F1 | [`storefront.test.ts`](tests/storefront.test.ts.md), [`catalogVersion.test.ts`](tests/catalogVersion.test.ts.md), [`catalogCacheSupport.test.ts`](tests/catalogCacheSupport.test.ts.md) | Vitest `unit` | public projection, client, fifth cached read |
| U-F2 | [`mostSold.test.ts`](tests/mostSold.test.ts.md), [`mostSoldContract.test.ts`](tests/mostSoldContract.test.ts.md) | Vitest `unit` | staff client, projection, contract examples |
| U-F3, E2E-49-04 | [`HomeMostSold.test.tsx`](tests/HomeMostSold.test.tsx.md), [`MostSoldCard.test.tsx`](tests/MostSoldCard.test.tsx.md), [`ReportsView.test.tsx`](tests/ReportsView.test.tsx.md), [`StorefrontComponents.test.tsx`](tests/StorefrontComponents.test.tsx.md) | Vitest `unit` | row, card, rank badge |
| E2E-49-05 | [`mostSoldSupport.test.ts`](tests/mostSoldSupport.test.ts.md) | Vitest `unit` | helper checks (passing) |

Existing specs changed for the new row: [`homeOffersPages`](tests/browser/homeOffersPages.spec.ts.md) (E2E-18-06 and the offer card lists), [`homeOffersA11y`](tests/browser/homeOffersA11y.spec.ts.md) (E2E-18-17), [`catalogCacheRegression`](tests/browser/catalogCacheRegression.spec.ts.md), [`catalogCacheApi`](tests/browser/catalogCacheApi.spec.ts.md) and [`catalogCachePages`](tests/browser/catalogCachePages.spec.ts.md) (five cached reads), [`reportsSupport`](tests/browser/reportsSupport.ts.md) (the Reports page's "absent" list), [`storefrontSupport`](tests/browser/storefrontSupport.ts.md) and [`testApi`](tests/browser/testApi.ts.md).

## Production interface (as built; the tests' assumptions held)

`src/lib/storefront.ts` exports `projectPublicMostSoldProducts(value)` (0, 1 or 10 cards, 12 accepted and 13 refused, extra card keys dropped), the client gains `mostSoldProducts()`, and the cached-read guard has a fifth path `/api/most-sold-products`. `src/storefront/loaders.ts` exports `mostSoldProductsOrNull()`. `src/lib/mostSold.ts` exports `loadStaffMostSold(session)` and `projectStaffMostSold(value)` (refuses more than 12 items, non-positive or non-integer units, increasing units, a partial null set, `windowEnd` before `windowStart` and a window that is not exactly 30 inclusive days). `src/storefront/HomeMostSold.tsx` is an async server component that renders nothing when the ranking is empty or failed. `ProductCard` takes an optional `rank?: number`. `src/reports/MostSoldCard.tsx` uses `useSession()`. `messages/en.json` gains `staffReports.mostSold.*` and `storefront.mostSold`, `mostSoldWindow` and `rankLabel`. The card copy the plan gives is used as written; the loading text "Loading Most Sold…" (not a `role="status"`), the failure text "Couldn't load Most Sold." and the button "Retry" are assumptions. These names are the tests' assumptions where the plan does not pin them.

## Isolation rules

- The schema is shared and the ranking is global, so each case that checks an order builds its Products with `outrank` (99-unit paid Orders until the smallest case Product beats every other Product; at most five rounds, else an `ENVIRONMENT BLOCK` error) and adds `99 × padding` to the units it expects.
- Sales are past-placed (`collectedOn`, D-1 or earlier). The run is forced with `awaitMostSoldRun`, which sets the stored business date back a day; the API runs with `APP_MOST_SOLD_RUN_AT=00:00` and `APP_MOST_SOLD_CHECK_INTERVAL=PT1S`.
- Every case removes its Orders in `finally` (`cleanupSales`: Orders to D-40, a run, and a check that its Products left the public read).
- E2E-49-45 holds `LOCK TABLE … IN SHARE MODE` in a spawned `psql` that is always rolled back; the log line is polled for, never slept for.
- No Tracking Number, id, name, mobile, address, username or password in a title, assertion message or demo line.

## Deviations and open points

- `ServerHtml` gains `offerCardNames` and `mostSoldCardNames` instead of parsing HTML in specs; `cardNames` keeps its meaning.
- `mostSoldOutagePort` (3119 + shift) is a new port constant in `testApi.ts`; the CORS list is unchanged because the outage site only renders on the server.
- The adapter with an `empty` mode lives in `mostSoldSupport.ts`; the `mostSold` kind was added to `catalogCacheSupport` and its dependent specs, and `catalogCachePages` also asserts one `mostSold` read per load (beyond the plan's list).
- E2E-49-50's "earlier rows are kept when a Retry also fails" is not meaningful (the card is read once and a failed first load has no rows); the test is: failure, a failing Retry keeps the alert, a good Retry recovers.
- E2E-49-41 Y4 uses `returnedOrder` (Out for delivery, Failed, Returned). Y6 is placed 31 days ago and delivered and collected two minutes ago.
- The E2E-49-48 column counts (2, 3, 5 at 375, 768, 1280 px) mirror the Offers row.
- The a11y fixture and E2E-49-44 assume the Reports card renders even when the summary read fails.

## Running (focused, from `frontend`)

```powershell
npx vitest run --project unit tests/mostSoldSupport.test.ts tests/testApi.test.ts tests/catalogCacheSupport.test.ts
npx vitest run --project unit tests/mostSold.test.ts tests/mostSoldContract.test.ts tests/storefront.test.ts tests/catalogVersion.test.ts tests/HomeMostSold.test.tsx tests/MostSoldCard.test.tsx tests/ReportsView.test.tsx tests/StorefrontComponents.test.tsx
npx playwright test --grep "@t49"
npx playwright test --grep "E2E-49-47"
```

## Record of checks (2026-12-19, uncommitted changes on `a67248b1`)

- `npx vitest run --project unit tests/mostSoldSupport.test.ts tests/testApi.test.ts tests/catalogCacheSupport.test.ts`: 3 files, 144 tests passed.
- `npx playwright test --list tests/browser/mostSold`: 42 tests in 6 files (both projects) parse; the edited catalog and storefront specs list too.
- After the production code (2026-12-19, uncommitted on `d32eff15`): `npx vitest run --project unit` on `mostSold`, `mostSoldContract`, `storefront`, `catalogVersion`, `HomeMostSold`, `MostSoldCard`, `ReportsView`, `StorefrontComponents`, `mostSoldSupport`, `testApi`, `catalogCacheSupport`: 11 files passed. `npx tsc --noEmit` and `npm run lint` are clean. The full unit project has 8 files of older browser-support helper tests failing only because `TEST_DB_HOST`/`TEST_DB_PORT` are not set (environment block, not Ticket 49).
- Test correction: `mostSoldContract.test.ts` gained `vi.mock('server-only', () => ({}))`, as the other tests that import `storefront.ts` have, so it can load.
- Earlier (2026-12-19) not run: the integration project and every Playwright case; both ran on 2026-12-20 (below).
- Focused run (2026-12-20, uncommitted on `2531bc09`): full unit project 147 files / 4579 tests, `tsc` and lint clean; `mostSold.integration.test.ts` 3 passed (API started through `startTestApi`); Playwright `mostSold`, `homeOffersPages`, `homeOffersA11y`, `catalogCache*` and `reports*` on Chrome and Edge: 176 passed, 4 skipped (both demos).
- Test corrections from that run: E2E-49-41 and the demo now ready the Order and revise it while Ready (`collectedOn(..., { revised })`, `deliveredOrder(..., { alreadyReady })`), because the shared builders asserted an unrevised detail; E2E-49-44 compares the Reports tiles with the page's default Last 30 days read and refuses a numeric `units` key (the staff column title `"units":"Units"` is message copy); `expectKeyboardOrder` skips `tabindex="-1"` links such as the card image link (E2E-49-48).
