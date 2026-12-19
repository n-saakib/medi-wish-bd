# `tests/browser/mostSoldRegression.spec.ts`

Source: [`tests/browser/mostSoldRegression.spec.ts`](../../../tests/browser/mostSoldRegression.spec.ts)

## Purpose

Ticket 49 E2E-49-43, 45 and 46 ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)). Helpers: [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Tags: `@t49 @t49-T6`, plus `@regression`, `@recovery`, `@cross-14-49`, `@cross-48-49`, `@cross-50-49`.


- **E2E-49-43**: a deactivated Product leaves the row and the staff list, its page is 404, the others keep their order; active again it returns.
- **E2E-49-45**: a spawned `psql` holds `LOCK TABLE most_sold_products IN SHARE MODE` while the run is made due; the log gains `Most Sold recalculation failed:` (polled, never slept for), `computed_at` and `business_date` do not change, the card and the homepage keep the last good list; after the lock is released `computed_at` changes and the card shows the new time.
- **E2E-49-46**: under the Ticket 48 fake clock three 30 s Dashboard reads send no Most Sold request and the page shows none; the Reports card is read once on mount and the 4-minute refresh reads the summary but not the card; the stored run is unchanged (a Dhaka midnight during the case is an environment block, checked before that comparison).


Written test-first on 2026-12-19. Before the feature each test fails at its first positive control (the Most Sold routes, the homepage row or the Reports card do not exist). Not yet run against the harness.
