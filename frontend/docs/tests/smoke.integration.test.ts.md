# `tests/smoke.integration.test.ts`

Source: [`../../tests/smoke.integration.test.ts`](../../tests/smoke.integration.test.ts)

## Purpose and behavior

Smoke tests call the real backend specified by `MEDI_WISH_API_URL`. A missing URL fails with a setup message; there is no mock or development-database fallback.

The `story 01` case calls `probeHealth` and requires both public liveness and readiness to be `up`.

Ticket55's denied-path cases: anonymous `GET /api/user/me` must return `401 AUTHENTICATION_REQUIRED`. Registration with a synthetic password shorter than the accepted minimum must return `400 INVALID_REQUEST`. Both responses have only the bounded `code`, `message` and `requestId` error envelope, excluding stack traces. The invalid registration response must not echo the submitted username, mobile or password. These requests reject redirects and have a five-second abort budget.

The [session integration test](session.integration.test.ts.md) owns the successful registration and sign-in journey. Run through `npm run test:integration` against an isolated test backend. CI's `api-smoke` job runs it through the test-API harness command ([test API page](browser/testApi.ts.md)), which starts the jar and sets `MEDI_WISH_API_URL`; the job's skipped-test guard would fail it if these cases skipped.

## Recorded verification

Post-review verification on 2026-10-05 over base `8b6924c`: `node tools/health-probe.ts --wait 90` and `npm run test:integration` both exited 0 against the task-owned backend and isolated PostgreSQL role. All 18 tests across four integration files passed, including both denied-path cases; the backend process and role were cleaned up afterward.
