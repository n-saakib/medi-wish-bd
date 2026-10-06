# `tools/health-probe.ts`

Source: [`../../tools/health-probe.ts`](../../tools/health-probe.ts)

## Purpose and behavior

The CLI reads `MEDI_WISH_API_URL`, defaulting to `http://127.0.0.1:8080`. With no arguments, it preserves the existing one-shot contract: print the normalized liveness/readiness JSON and exit `0` when both are `up`, otherwise `1`.

`node tools/health-probe.ts --wait 90` checks immediately and retries every second for at most 90 seconds through `waitForHealth`. It prints only changed normalized states (`waiting: up/down`, for example), ending in `healthy` when both groups are up. It exits `0` for healthy and `1` at the deadline. URLs, credentials, response bodies, headers and exception details never appear in output.

`--wait` accepts one integer from 1 through 600. Missing values, nonnumeric or fractional values, out-of-range values and unknown or extra arguments produce only the fixed usage message on stderr and exit `2`, before any HTTP request.

## Verification

`tests/health-probe.integration.test.ts` runs the real CLI with controlled loopback HTTP fixtures: one-shot success/degraded readiness, argument validation, immediate and delayed startup, deadline expiry, and safe output for body/header/URL credentials. Run it with `npx vitest run --project integration tests/health-probe.integration.test.ts`; it requires no backend. Health unit tests exercise the waiting clock and HTTP normalization separately. The full integration suite also checks the real backend.

## Recorded verification

Post-review verification on 2026-10-05 over base `8b6924c`: all 14 controlled CLI tests passed; the real-backend `--wait 90` probe exited 0 before the 18-test integration suite passed. After stopping that task-owned backend, `--wait 1` printed normalized unavailable states and exited 1. Node 24.21.0 / npm 11.19.0 were used.
