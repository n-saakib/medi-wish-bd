# `tests/browser/mostSoldSupport.ts`

Source: [`tests/browser/mostSoldSupport.ts`](../../../tests/browser/mostSoldSupport.ts)

## Purpose

Ticket 49 browser helpers, not a spec ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)): the two routes and the strict body checks (`checkPublicBody`, `checkStaffBody`, `expectParity`), an API client for both reads (`mostSoldApi`), the run row (`readMostSoldRun`, `storedMostSoldIds`), `awaitMostSoldRun` (sets the stored business date back a day so the packaged API's 1 s check recalculates, then polls `computed_at`; refuses a never-calculated ranking) and `makeMostSoldRunDue`, `holdMostSoldProductsLock` (a spawned `psql` that holds `LOCK TABLE … IN SHARE MODE`, always rolled back and reaped), a sales desk that builds past-placed Delivered and paid Orders (`openDesk`, `soldPaid`, `placeUnits`, `soldOnDay`), `paddingFor` and `outrank` (99-unit paid Orders until the case's smallest Product beats every other Product, at most five rounds, else an `ENVIRONMENT BLOCK` error), `placeInsideWindow` and `placedDhakaDateOf` (move an Order that must not count to a day inside the window and read its stored Dhaka placed date, so only its status or payment keeps it out), `cleanupSales` (moves the Orders to D-40, forces a run and asserts the Products left the ranking), the English copy, the page objects of the homepage row and the Reports card, `stubMostSold` and a loopback API adapter with an `empty` mode.

The SQL helpers run only against the run's own test schema. Unit checks: [`mostSoldSupport.test.ts`](../mostSoldSupport.test.ts.md).
