# `tests/browser/dashboardDemo.spec.ts`

Source: [`tests/browser/dashboardDemo.spec.ts`](../../../tests/browser/dashboardDemo.spec.ts)

## Purpose

Ticket 48 E2E-48-30 ([`ticket-48-e2e.md`](../../ticket-48-e2e.md)). Helpers: [`dashboardSupport.ts`](dashboardSupport.ts.md). Tags: `@t48 @t48-T8`.

The opt-in demonstration; skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository. Writes `steps.txt` with the revision and fixed-phrase PASS lines.

Reports (step 5) opens in its own context because the Dashboard's context has a paused clock.

Written test-first on 2026-12-19; not run (no production code yet).
