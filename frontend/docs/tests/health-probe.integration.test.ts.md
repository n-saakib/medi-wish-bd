# `tests/health-probe.integration.test.ts`

Source: [`../../tests/health-probe.integration.test.ts`](../../tests/health-probe.integration.test.ts)

## Purpose and cases

These tests launch the actual `tools/health-probe.ts` with the current Node executable, exercising process exit codes and output through controlled loopback HTTP fixtures. They require no backend service or credentials.

- One-shot UP endpoints return normalized JSON and exit `0`; OUT_OF_SERVICE readiness returns `up`/`down` and exit `1`.
- Invalid, missing, fractional, excessive, unknown or extra CLI arguments return fixed safe usage and exit `2`.
- Waiting returns `healthy` immediately for an already healthy API or after readiness retries, with only state-change lines.
- A response containing extra diagnostic fields reaches the deadline with `invalid-response`, exit `1`, and no body/header values printed.
- An unreachable credential-bearing URL reaches the deadline with `unavailable`, exit `1`, and no URL or credential values printed.

The child receives an overridden `MEDI_WISH_API_URL`, has a ten-second watchdog, and its stdout/stderr are captured. Fixtures bind loopback on an ephemeral port and close in `finally` after each test.

## Verification

From `frontend/`: `npx vitest run --project integration tests/health-probe.integration.test.ts`. The broader integration suite also includes real-backend health, session and denied-path smoke tests.

## Recorded verification

Post-review verification on 2026-10-05 over base `8b6924c`: all 14 controlled CLI tests passed. The complete real-backend integration command passed 18 tests across four files after `node tools/health-probe.ts --wait 90` returned exit 0. A separate stopped-API probe with `--wait 1` returned unavailable states and exit 1.
