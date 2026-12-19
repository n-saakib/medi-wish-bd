# `tests/ReportsView.test.tsx`

Source: [`tests/ReportsView.test.tsx`](../../tests/ReportsView.test.tsx)

## Purpose

U-50-F3 and U-50-F4: `src/reports/ReportsView.tsx` with fake timers, a stubbed `document.visibilityState`, the real providers and a session client over a scripted `fetch`. Covers the loading status and five figures for Last 30 days, pressed presets, zeros and large and negative figures, first-load and refresh failures, `401`, `403`, other roles, period changes (Custom only opens the form), date checks against the Dhaka day, the server `400` message, focus on Refresh, Retry (also while a scheduled read is in flight) and errors, latest-answer-wins and the 240 s schedule that pauses while hidden.

Written test-first on 2026-12-16; passes with the implemented view.

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../ticket-49-e2e.md). The mocked `authenticatedFetch` routes by path: `/api/staff/most-sold` counts its calls and is answered by a per-test body; any other path must be the summary. The Totals region has no link and no table. New block **E2E-49-04** (8 tests): the card's presence and rows, no read for a Customer, the card is not part of the 240 s refresh and is not read by Refresh or a preset change, the never-calculated and empty lines, a failure with Retry, a 403 and a reversed (increasing) body treated as a failure.
