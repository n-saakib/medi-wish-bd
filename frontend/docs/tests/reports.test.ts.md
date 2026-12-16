# `tests/reports.test.ts`

Source: [`tests/reports.test.ts`](../../tests/reports.test.ts)

## Purpose

U-50-F1 and U-50-F2: the planned `src/lib/reports.ts` client with an injected session and no server. Covers the preset and custom query strings, one `GET /api/staff/reports/summary` per read, the exact body projection (any key order, 11-digit amounts, signed net), refusal of malformed bodies and of an answer whose echo differs from the request, bounded errors that never read the API message, `customRangeProblem` (choose, order, future, length; 366 days inclusive across a leap day), `refreshDelay` and `formatSignedTaka` with U+2212.

Written test-first on 2026-12-16; it cannot load until the module exists.
