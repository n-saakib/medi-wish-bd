# `tools/environment-isolation-probe.ts`

Source: [`../../tools/environment-isolation-probe.ts`](../../tools/environment-isolation-probe.ts)

## Purpose

Ticket 54 (54.T3) consumer for a manual two-instance demonstration: it shows, through the real API, that credentials issued by one environment are refused by the other. It sits next to [`tools/health-probe.ts`](health-probe.ts.md) and, like it, prints compact output and sets the exit code. An operator runs it as a command against two running instances.

## Behavior

- **`parseProbeArguments(args)`** takes exactly two arguments, the production and the testing API URL, and returns their origins. Each must be an `http` or `https` URL on `127.0.0.1`, `localhost` or `[::1]` without credentials, path, query or fragment. The probe registers synthetic Customers, so it never talks to anything but a local instance. Errors are fixed text (`usage`, `urlRule`) and never echo the argument.
- **`probeIsolation(targets, options)`** registers and signs in one synthetic Customer per instance (`t54-prod-…` with an `017…` mobile, `t54-testing-…` with `018…`), keeping its Bearer token and `MW_REFRESH` cookie in memory. It then replays, for each credential, both foreign directions first and the two own ones last (an own refresh rotates the cookie):
  - **bearer:** `GET /api/user/me` with `Authorization: Bearer …`;
  - **refresh:** `POST /api/auth/refresh` with the refresh cookie plus the receiving instance's own double-submit CSRF pair (`GET /api/auth/csrf`), so a `401` is the refresh decision and not a CSRF refusal;
  - **guest-order:** `GET /api/guest-orders/current` with the `MW_GUEST_ORDER` cookie, only for an instance whose target carries a `guestOrderCookie` (the caller obtains it by placing and opening a guest Order).

  A foreign replay passes on `401`, an own one on `200`. Each row is `{ credential, from, to, expected, status, pass }`; `status` is the HTTP status, `timeout` (default 10 s per request, `options.timeoutMs`), `unreachable` or `invalid-response`. Replay bodies are cancelled unread. A failed registration or sign-in rejects with `<instance>: Customer registration|sign-in answered <status>` only.
- **`formatReport(rows)`** prints one line per replay, for example `bearer production -> testing: expected refused, got 401 - pass`. **`isolationHeld(rows)`** is true only when at least one replay ran and all passed.
- **`runProbe(args, output, options)`** is the command: it prints the report (or one fixed error line) and returns `0` only when isolation held, otherwise `1`. The script runs it when started directly:

  ```powershell
  node tools/environment-isolation-probe.ts http://127.0.0.1:18121 http://127.0.0.1:18122
  ```

  Without a guest-order cookie the command replays Bearer tokens and refresh cookies only (8 rows); `probeIsolation` with a cookie for both instances adds the guest-order rows (12).

## Privacy

Output carries only instance names, status codes and pass/fail: no token, cookie, CSRF value, password, username, mobile or response body. Only the probe's own failures (fixed text, an instance name or a status) are printed; any other error prints a generic line.

## Verification

[`tests/environmentIsolationProbe.test.ts`](../tests/environmentIsolationProbe.test.ts.md) (U-54-04) with a mocked two-instance `fetch`. No automated test runs the tool against a real API; it also replays each credential on its own instance and expects `200`, so a wrong request shows as a failed row when it runs. That the backend refuses the other environment's credentials is tested by [`EnvironmentIsolationIT`](../../../backend/docs/src/test/java/bd/mediwish/catalog/EnvironmentIsolationIT.java.md). Ticket 54 E2E plan: N-54-01, UAT-54-01.
