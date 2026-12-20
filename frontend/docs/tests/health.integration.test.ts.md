# `tests/health.integration.test.ts`

Source: [`../../tests/health.integration.test.ts`](../../tests/health.integration.test.ts)

## Purpose

This test checks the frontend health consumer against the actual running backend, closing the boundary that unit mocks cannot cover.

## Case covered

The `story 01` test reads `MEDI_WISH_API_URL`, fails with an actionable setup error when it is missing, calls `probeHealth`, and requires both public liveness and readiness states to be `up`. The `story 14` test calls the live staff Product list without credentials and requires a 401 bounded error envelope and no-store response.

The test does not use development credentials and does not mutate data. It should point at the dedicated test backend/database when run in an environment with a live service.

## Verification

Start the backend, set `MEDI_WISH_API_URL` to its base URL, and run `npm run test:integration` from `frontend/`. Vitest assigns this file to the `integration` project based on its filename. The normal `npm run test` command intentionally runs unit tests only.

Ticket 65: the backend this suite runs against must answer English API text, so a backend started by hand also needs `APP_I18N_DEFAULT_LOCALE=en` (the packaged default is Bangla). The test API of `tests/browser/testApi.ts` sets it for you (`MEDI_WISH_TEST_API_LOCALE`, default `en`).
