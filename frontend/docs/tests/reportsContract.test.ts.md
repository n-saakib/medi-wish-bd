# `tests/reportsContract.test.ts`

Source: [`tests/reportsContract.test.ts`](../../tests/reportsContract.test.ts)

## Purpose

Checks the examples in [`fixtures/reportsContract.json`](fixtures/reportsContract.json.md) against the planned production client: every request example maps to its query string, every success body is accepted by the projection unchanged, malformed variants are refused and the negative net stays a signed string.

Written test-first on 2026-12-16; it cannot load until `src/lib/reports.ts` exists.
