# `tests/dashboardSupport.test.ts`

Source: [`tests/dashboardSupport.test.ts`](../../tests/dashboardSupport.test.ts)

## Purpose

U-48-H1 of Ticket 48: unit checks of [`tests/browser/dashboardSupport.ts`](browser/dashboardSupport.ts.md) with no browser or API. `expectWorkQueues` refusals; `ageText`, `oldestText`, `bucketLabels` and `bucketOf`; `queueDelta`; the SQL built by `ageBy`, `ageOrder` and `olderThanAll` through a mocked `execFileSync`; the request counter; the capture (a body only for a `200`, `last()` ignoring failures) and `countWorkQueuesReads`; an oldest anchor above 115 days through `olderThanAll`; `awaitDashboardSettled` on a fake page; `holdOlderRead`, `failWorkQueuesReads` and `stubWorkQueues` (checked and unchecked) on fake routes; `workQueuesApi`, `expectParity` and `fiftiethLoad`; and the malformed-id refusal of `closeOut`. The status paths of `closeOut` are not unit-tested: they need `storedOrderOf` and the database.

Passes (123 tests, 2026-12-19).
