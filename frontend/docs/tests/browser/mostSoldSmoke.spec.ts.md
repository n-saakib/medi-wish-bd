# `tests/browser/mostSoldSmoke.spec.ts`

Source: [`tests/browser/mostSoldSmoke.spec.ts`](../../../tests/browser/mostSoldSmoke.spec.ts)

## Purpose

Ticket 49 E2E-49-47 ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)). Helpers: [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Tags: `@t49 @t49-T7 @smoke`.


Part of the post-merge Sanity set (with E2E-49-30 and `npm run probe`). One Product with a past-placed, Delivered and paid 99-unit Order is first on the anonymous homepage (and after a reload) and first on a Moderator's Reports card; a Customer at the staff page is sent to `/account`. The duration is attached; the sale is removed in `finally`.


Written test-first on 2026-12-19. Before the feature each test fails at its first positive control (the Most Sold routes, the homepage row or the Reports card do not exist). Not yet run against the harness.
