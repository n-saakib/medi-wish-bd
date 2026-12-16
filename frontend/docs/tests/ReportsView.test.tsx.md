# `tests/ReportsView.test.tsx`

Source: [`tests/ReportsView.test.tsx`](../../tests/ReportsView.test.tsx)

## Purpose

U-50-F3 and U-50-F4: `src/reports/ReportsView.tsx` with fake timers, a stubbed `document.visibilityState`, the real providers and a session client over a scripted `fetch`. Covers the loading status and five figures for Last 30 days, pressed presets, zeros and large and negative figures, first-load and refresh failures, `401`, `403`, other roles, period changes (Custom only opens the form), date checks against the Dhaka day, the server `400` message, focus on Refresh, Retry (also while a scheduled read is in flight) and errors, latest-answer-wins and the 240 s schedule that pauses while hidden.

Written test-first on 2026-12-16; passes with the implemented view.
