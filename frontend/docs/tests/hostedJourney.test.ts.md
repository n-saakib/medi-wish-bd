# `tests/hostedJourney.test.ts`

Source: [source](../../tests/hostedJourney.test.ts).

## Purpose

Ticket 57 **U-57-11 to U-57-13**: unit tests for the hosted checks and journey, [`tools/hosted-journey.ts`](../tools/hosted-journey.ts.md). A mocked `fetch` plays one hosted site: probes, home page, metrics, Product search, Delivery Fee, registration, sign-in, placing and reading an Order, and the refused staff route. No server is started.

## Cases covered

- **Origins:** `https` and loopback `http` (`localhost`, `127.0.0.1`, `[::1]`) are accepted and normalized; `http` to another host, user info, a path or a query print the one fixed rule, exit `1` and send no request, for both commands.
- **Journey failures:** no Product of exactly that name, another Delivery Fee, an Order total that is not price plus fee, an Order that cannot be read, and a staff route that answers each exit `1` after the passed steps and one `FAIL` line.
- **Check failures:** a readiness probe that is not `200` and `/actuator/metrics` that is not `404` exit `1` with their line; the tests pass no wait.
- **Output:** a good journey prints only step names, status codes and `pass`, twice over with one delivery mobile; a request that throws is `unreachable` without its message; a check whose first request fails still passes within its wait.

## Running

From `frontend/`: `npx vitest run --project unit tests/hostedJourney.test.ts`.
