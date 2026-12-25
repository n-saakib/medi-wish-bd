# `tests/browser/dashboard.spec.ts`

Source: [`../../../tests/browser/dashboard.spec.ts`](../../../tests/browser/dashboard.spec.ts)

## Purpose

Ticket 48's staff **Dashboard** (`/staff/dashboard`) in the real browser against the packaged API and PostgreSQL. All cases carry `@t48`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-48-01, `@smoke` | both | A Moderator and an Admin follow Orders placed, approved, moved, failed and cancelled: no read before 30 s and one at 30 s on the fake clock; a tile opens the same Orders; Delivery load counts and drops the delivery person; a reload agrees; a plain visit adds only the work-queue read and leaves no identifier behind; a Customer's read is `403`. |
| E2E-48-21 | both | Stubbed figures: keyboard order, names, sections, captions, 44 px targets, amber ring, no live region until a failure; failed refresh, denial and failed first load announced. Then on the fake clock: routine reads announce nothing and never move focus; **Refresh** is busy while reading and refocused. |
| E2E-48-22 | both | 375, 768 and 1280 px and 200 % text, also with the largest figures and both alerts: no overflow, two rows of five tiles, staff home links aligned. |

## Data and limits

Helpers: [`dashboardSupport.ts`](dashboardSupport.ts.md). Figures of the journey are compared as changes from a first reading, because the schema is shared. Schedule, hidden tab, out-of-order answers, server time and age formats are covered by `tests/DashboardView.test.tsx` and the backend tests.

Step 11 (M reloads on the paused clock) ticks until the reloaded page has sent its read: the read is a 0 ms timer that exists only once the session is restored, which can be after the load event. A single 100 ms tick right after the navigation could pass before the timer was set, and the step then failed with "The dashboard read did not settle", on the dependency versions before Ticket 76 as well as after.
