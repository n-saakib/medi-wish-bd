# `orderHelpers.test.ts`

Source: [`../../tests/orderHelpers.test.ts`](../../tests/orderHelpers.test.ts)

Unit checks of the Order browser helpers whose failure would let a defect or a leak pass, with no running application or PostgreSQL (`node:child_process` is mocked; the SQL cases need `TEST_DB_HOST` and `TEST_DB_PORT`). One top-level `describe` per helper:

- [`cancellationRequestSupport.ts`](browser/cancellationRequestSupport.ts.md): the [C1 fixture](fixtures/cancellationRequestContract.json.md) shape check, the forbidden request keys (and the refusal of text that is not JSON) and the request counters.
- [`cancellationSupport.ts`](browser/cancellationSupport.ts.md): `expectSetting`, the cancel and cutoff matchers, the SQL readers, and `storedStatus` refusing a value that is not a Tracking Number before any SQL.
- [`orderHistorySupport.ts`](browser/orderHistorySupport.ts.md): history pages ordered by time, Confirmed and revised Orders, detail drift, equal not-found answers, list and detail matchers, and the cancellation options per status.
- [`revisionSupport.ts`](browser/revisionSupport.ts.md): revised totals without rounding, the taka pattern, the integer-only readers and the revise matcher.

The Tracking Number guard the SQL readers share is tested in [`staffOrdersSupport.test.ts`](staffOrdersSupport.test.ts.md). Run with `npx vitest run --project unit tests/orderHelpers.test.ts`.
