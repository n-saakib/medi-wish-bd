# `tests/browser/dashboardA11y.spec.ts`

Source: [`tests/browser/dashboardA11y.spec.ts`](../../../tests/browser/dashboardA11y.spec.ts)

## Purpose

Ticket 48 E2E-48-21 and 22 ([`ticket-48-e2e.md`](../../ticket-48-e2e.md)). Helpers: [`dashboardSupport.ts`](dashboardSupport.ts.md). Tags: `@t48 @t48-T7 @a11y @compat`.

Keyboard order, labels, announcements, focus stability across routine refreshes and 44 px targets (21); no overflow at 375 and 768 px in every state, two rows of five tiles at 1280 px, 200 % text and the staff home spacing (22). The shared `expectKeyboardOrder` does not count `summary`, so the spec has its own order check that does.

Written test-first on 2026-12-19; not run (no production code yet).

Fix (2026-12-20): `staffHomeBoxes` waits for the "Staff pages" navigation before counting links, since the staff home shows "checking" until `GET /api/staff/me` answers (E2E-48-22 read zero links right after `goto`).
