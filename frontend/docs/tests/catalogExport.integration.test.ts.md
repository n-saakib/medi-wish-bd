# `tests/catalogExport.integration.test.ts`

Source: [`../../tests/catalogExport.integration.test.ts`](../../tests/catalogExport.integration.test.ts)

## Purpose

Real-backend, fixture-free Ticket 22 contract guard through `MEDI_WISH_API_URL`. An anonymous `GET /api/staff/products/export?format=csv` must return `401` with the bounded `{code: AUTHENTICATION_REQUIRED, message, requestId}` envelope correlated to an `X-Request-ID` that must be a lowercase UUID, `WWW-Authenticate: Bearer`, `Cache-Control: no-store` and no `Content-Disposition`. No actor or Product is seeded, no mock or conditional skip is used; a missing URL fails with the shared setup message.

The probe passes before and after the export implementation (the existing staff-catalog security matcher already refuses it); it guards the contract only. The real client, CORS exposure of `Content-Disposition` and the file name are proven by browser cases E2E-22-09 and E2E-22-20; the API behavior by backend `CatalogExportIT` and `CatalogExportRegressionIT`.

## Verification

2026-11-30, working changes over `00accb4`: the test API from `tests/browser/testApi.ts` (cluster 55433) with `npx vitest run --project integration tests/catalogExport.integration.test.ts` in place of the full suite in the documented one-liner: 1 file, 1 test passed, exit 0; ports 18115/3115 were free afterwards. The later UUID-pattern assertion was lint- and type-checked only (`npx eslint`, `npx tsc --noEmit -p .`); it was not rerun live because the test ports were in use by another session.
