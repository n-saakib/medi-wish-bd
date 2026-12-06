# `tests/placementAttempt.test.ts`

Source: [`tests/placementAttempt.test.ts`](../../tests/placementAttempt.test.ts)

## Purpose

U-F4 for the [checkout retry memory](../src/checkout/placementAttempt.ts.md) (jsdom): only `{v, placementId, mode}` is stored in `sessionStorage` (nothing in `localStorage`); malformed records read as absent; a record of the other mode reads as absent and stays stored; `store` replaces and `clear` removes; `clear` with another id leaves the record; a refused `setItem` keeps a stable in-memory id until cleared with that id.
