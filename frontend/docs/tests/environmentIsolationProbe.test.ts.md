# `tests/environmentIsolationProbe.test.ts`

Source: [source](../../tests/environmentIsolationProbe.test.ts).

## Purpose

Ticket 54 **U-54-04**: unit tests for the 54.T3 consumer [`tools/environment-isolation-probe.ts`](../tools/environment-isolation-probe.ts.md). A mocked `fetch` plays two separate instances, each with its own users, access tokens, refresh cookies, CSRF pairs and guest-order grants (as two databases would); an optional "leak" makes one instance accept every credential of one kind, as a shared database would. No server is started.

## Cases covered

- **Arguments:** two loopback origins (`127.0.0.1`, `localhost`, `[::1]`, `http` or `https`) are accepted and normalized; zero, one or three arguments give the usage line; a non-URL, a `file:` URL, a remote or deceptive host, credentials, a path, a query or a fragment in either position give the fixed URL rule without echoing the value.
- **Isolated instances:** 12 rows (bearer, refresh, guest-order; both foreign directions refused with `401`, both own ones accepted with `200`) all pass; one Customer is registered per instance; the refresh replays reach the receiving instance in the order foreign, then own.
- **Missing guest-order cookie:** only the instance that has one gets guest-order rows.
- **Leaks:** an instance that accepts a foreign Bearer token, refresh cookie or guest-order cookie produces exactly one failing row (`status 200`, `expected refused`) and `isolationHeld` is false.
- **Non-2xx, timeout, unreachable:** a `500` is reported by status only, without its body; a replay that outlives the timeout is `timeout`; a failed connection is `unreachable`; all fail.
- **Sign-in failure:** a registration `409` rejects with `testing: Customer registration answered 409`, naming neither the Customer nor the password.
- **Command output:** a passing run prints 8 lines of the documented shape and exits `0`; no password, token, refresh cookie or CSRF value the run saw or issued, and no synthetic username or mobile, appears in the output; a leak exits `1` with the failing line; a bad argument prints one fixed line, exits `1` and sends no request; a `fetch` that throws is reported as `unreachable` without its message.

Written on 2026-12-09 together with the probe (Ticket 54 T3).

## Running

From `frontend/`: `npx vitest run --project unit tests/environmentIsolationProbe.test.ts`.
