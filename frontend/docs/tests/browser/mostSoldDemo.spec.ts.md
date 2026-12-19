# `tests/browser/mostSoldDemo.spec.ts`

Source: [`tests/browser/mostSoldDemo.spec.ts`](../../../tests/browser/mostSoldDemo.spec.ts)

## Purpose

Ticket 49 E2E-49-60 ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)). Helpers: [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Tags: `@t49 @t49-T8`.


The demonstration; skipped without `MEDI_WISH_DEMO_DIR`. Writes `steps.txt` (revision and one PASS line per step in fixed phrases) and a screenshot per step: a kept sale is listed, a fully refunded sale is still counted, a reduced Order counts the reduced packs, a returned parcel (99 units, moved into the window after it is returned, so only its status keeps it out) is not listed, an inactive Product leaves the row, the staff card matches the API and a Customer is refused. Every sale is moved out of the window in `finally`.


Written test-first on 2026-12-19. Before the feature each test fails at its first positive control (the Most Sold routes, the homepage row or the Reports card do not exist). Not yet run against the harness.
