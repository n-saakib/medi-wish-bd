# `tests/browser/dashboardSupport.ts`

Source: [`tests/browser/dashboardSupport.ts`](../../../tests/browser/dashboardSupport.ts)

## Purpose

Browser helpers of Ticket 48 (not a spec): the contract types and `expectWorkQueues`; `workQueuesApi`; SQL age helpers (`ageOrder`, `olderThanAll`, `sameInstant`); the oracles `oldestText`, `bucketLabels`, `bucketOf` and `queueDelta`; `dashboardCopy` and `dashboardUi`; `syntheticWorkQueues` bodies; the request match, `captureWorkQueues`, `countWorkQueuesReads` and `awaitDashboardSettled` (the real-time settle rule); `settledAfter`, `lastBodyOf`, `openClocked`, `pressRefresh`, `tick` and `openDashboard` (which registers the page's capture when the test has not); the routes `failWorkQueuesReads` and `stubWorkQueues` (with an `unchecked` option for a `200` the page must refuse); the request counter; and the close-out helpers `closeOutAll`, `raiseLoad` and `fiftiethLoad`. Its units are in [`reportHelpers.test.ts`](../reportHelpers.test.ts.md).

The capture keeps a body only for a `200`: a routed `500` is captured with its status and a null body, so `last()` and `lastBodyOf` never return an error envelope. Age SQL accepts up to nine digits (an Order older than 115 days). `expectWaiting` compares the Waiting time cells in grouped form (`toLocaleString('en-US')`), matching the page and the tile values.

Written test-first on 2026-12-19; reviewed and corrected on 2026-12-19.
