# `reportHelpers.test.ts`

Source: [`../../tests/reportHelpers.test.ts`](../../tests/reportHelpers.test.ts)

Unit checks of the dashboard and report browser helpers whose failure would let a defect pass or hang a run, with no running application or PostgreSQL (one file-wide `node:child_process` mock, stubbed run schema and loopback database variables, one fake page). One top-level `describe` per helper:

- [`dashboardSupport.ts`](browser/dashboardSupport.ts.md): one wrong value per check of `expectWorkQueues` (the delivery load in its own case), the ageing SQL on one Order, the request counter, the capture and settle wait, the failed and stubbed reads, and the `workQueuesApi` read.
- [`reportsSupport.ts`](browser/reportsSupport.ts.md): the report shape, money and deltas, the past-dating SQL on one Order, the counters, the CSV and export-header checks, the no-download wait, aborted exports, the export capture and `expectNoneOf`.

Run with `npx vitest run --project unit tests/reportHelpers.test.ts`.
