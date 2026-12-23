# `tests/health-probe.integration.test.ts`

Source: [`../../tests/health-probe.integration.test.ts`](../../tests/health-probe.integration.test.ts)

## Purpose and cases

These tests launch the actual `tools/health-probe.ts` with the current Node executable, exercising process exit codes and output through controlled loopback HTTP fixtures. They require no backend service or credentials.

Five cases, 14 executed, each with a 15 s limit:

- **One-shot (2 rows):** both groups UP prints `up`/`up` and exits `0`; OUT_OF_SERVICE readiness (`503`) prints `up`/`down` and exits `1`. Each row requests both health paths and prints exactly the normalized JSON line.
- **Invalid arguments (7 rows):** invalid, missing, fractional, excessive, unknown or extra CLI arguments return fixed safe usage and exit `2`.
- **Wait boundaries (1 and 600 s) and retries:** waiting returns `healthy` immediately for an already healthy API or after readiness retries, with only state-change lines.
- **Wait timeouts (2 rows):** answers with extra diagnostic fields print `invalid-response`, and an unreachable credential-bearing URL prints `unavailable`. Each reaches its deadline, exits `1`, prints that line only and nothing on stderr, so no body, header, URL or credential value appears.

The child receives an overridden `MEDI_WISH_API_URL`, has a ten-second watchdog, and its stdout/stderr are captured. Fixtures bind loopback on an ephemeral port and close in `finally` after each test.

## Verification

From `frontend/`: `npx vitest run --project integration tests/health-probe.integration.test.ts`. The broader integration suite also includes real-backend health, session and denied-path smoke tests.

## Recorded verification

Post-review verification on 2026-10-05 over base `8b6924c`: all 14 controlled CLI tests passed. The complete real-backend integration command passed 18 tests across four files after `node tools/health-probe.ts --wait 90` returned exit 0. A separate stopped-API probe with `--wait 1` returned unavailable states and exit 1.

Ticket 70, 2026-12-24, working tree over `9d344aec`: the two one-shot cases and the two timeout cases are each one table now; all 14 executed cases passed.
