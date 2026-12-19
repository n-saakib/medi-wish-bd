# `tests/ReportsView.test.tsx`

Source: [`tests/ReportsView.test.tsx`](../../tests/ReportsView.test.tsx)

## Purpose

U-50-F3 and U-50-F4: `src/reports/ReportsView.tsx` with fake timers, a stubbed `document.visibilityState`, the real providers and a session client over a scripted `fetch`. Covers the loading status and five figures for Last 30 days, pressed presets, zeros and large and negative figures, first-load and refresh failures, `401`, `403`, other roles, period changes (Custom only opens the form), date checks against the Dhaka day, the server `400` message, focus on Refresh, Retry (also while a scheduled read is in flight) and errors, latest-answer-wins and the 240 s schedule that pauses while hidden.

Written test-first on 2026-12-16; passes with the implemented view.

Ticket 51 U-51-F2: the six buttons (Refresh, Download CSV, four pills; a deliberate edit of the Ticket 50 count and absent list); Download CSV is disabled before totals, after a first-load failure and while another period loads; texts equal `messages/en.json`; the applied query is exported, not typed Custom dates; one request for a double press, `aria-busy`, focus restored; success saves the blob under the server name with no message or extra read; a failure shows its own focused alert, keeps totals and time, returns on a second failure with focus again and is cleared by a retry or a period change; it coexists with the refresh warning; `403` starts the existing read and clears the totals; `401` shows no alert; a late answer after a period change is saved under its own name; the file is still saved after unmount, and a `403` after unmount starts no read; the 240 s schedule is not restarted by a download; a late failure after a period change shows the alert and the next period change clears it; a read that clears the totals (`403`, `400`) clears a stale download alert. `saveFile` is replaced.
