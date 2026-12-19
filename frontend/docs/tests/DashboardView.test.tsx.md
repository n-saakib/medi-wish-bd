# `tests/DashboardView.test.tsx`

Source: [`tests/DashboardView.test.tsx`](../../tests/DashboardView.test.tsx)

## Purpose

U-F2 of Ticket 48: the planned `src/dashboard/DashboardView.tsx` through the session provider, with a restored Moderator or Admin session and a deferred work-queue server (modelled on `ReportsView.test.tsx`). Covers the first load and its loading line, the ten tiles with counts and `Oldest` hints, the nine links, the Waiting time table and its bucket headers for `[24, 72]`, `[12, 48]`, `[1, 2]` and `[24, 168]`, the Delivery load disclosure and its truncation line, the empty store, identical output for Admin and Moderator, 401 and 403 handling, focus on a failed first load, the warn alert and stale dot after a failed refresh, Refresh and Retry enablement, latest-load-only, the 30 s schedule (no read at 29.9 s), a hidden tab, a stale dot when due on return, unmount cleanup, and routine reads that move no focus and change no live region.

Written test-first on 2026-12-19; fails until the view exists. The `Oldest` literals follow the C2 fixture (Out for delivery 2 d 20 h, Failed delivery 3 d 18 h).
