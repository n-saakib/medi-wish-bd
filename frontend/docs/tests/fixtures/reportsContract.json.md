# `tests/fixtures/reportsContract.json`

Source: [`tests/fixtures/reportsContract.json`](../../../tests/fixtures/reportsContract.json)

## Purpose

Synthetic contract examples of Ticket 50 (Impl C2 to C4): the route, presets, query strings and a custom range; success bodies (Last 7 days, custom, zero period, negative net) and the bounded `400`, `401` and `403` envelopes. Used by [`reportsContract.test.ts`](../reportsContract.test.ts.md), [`reportsSupport.test.ts`](../reportsSupport.test.ts.md) and the integration test.

Ticket 51 adds the `export` key (route, file name and the CSV example as one escaped string, `\uFEFF` BOM and `\r\n` records, with a negative net, so `core.autocrlf` cannot rewrite them) and `errors.internal` (the `500` envelope with the real message `The request could not be completed.`).
