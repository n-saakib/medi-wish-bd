# `tools/hosted-journey.ts`

Source: [`../../tools/hosted-journey.ts`](../../tools/hosted-journey.ts)

## Purpose

Ticket 57 hosted checks and journey: shows from outside that a deployed site answers, keeps its metrics hidden and takes an Order through the real API. [`docker/hosted.sh`](../../../docker/hosted.sh) runs it in a one-off container of the frontend image (`check` after every start, `journey` on demand), so the operator needs no Node; the operator steps are in [hosted testing](../../../backend/docs/hosted-testing.md). It runs with plain `node` and its type stripping, so it imports Node built-ins only and nothing from `src/lib`. The backend image carries it under `/app/hosted/`.

## Commands

```powershell
node tools/hosted-journey.ts check https://shop.example
node tools/hosted-journey.ts https://shop.example 60.00
```

The origin must be `https`, or `http` on `127.0.0.1`, `localhost` or `[::1]`, without user, password, path, query or fragment. Anything else prints the fixed `originRule` and sends no request.

## `check`

| Step | Request | Must answer |
| --- | --- | --- |
| liveness | `GET /actuator/health/liveness` | `200` |
| readiness | `GET /actuator/health/readiness` | `200` |
| home | `GET /` | `200` |
| metrics | `GET /actuator/metrics` | `404` |

A step that does not answer as expected is asked again every 5 seconds until 5 minutes have passed since the start, for a site that is still getting its first certificate.

## Journey

| Step | Request | Must be |
| --- | --- | --- |
| health | `GET /actuator/health/readiness` | `200` |
| product | `POST /api/products/search` for `Journey Test Tablet` | exactly one item of this name, with a price |
| fee | `GET /api/checkout/delivery-fee` | the expected fee |
| register | `POST /api/auth/register`, a new synthetic User | `201` |
| sign in | `POST /api/auth/login` | `200` with an access token |
| cart | `PUT /api/user/me/cart/lines/{id}`, quantity 1 | `200` |
| order | `POST /api/user/me/orders` (COD, quantity 1) | `201`, total is price plus fee |
| read back | `GET /api/user/me/orders?page=0`, then `/{id}` | the same Tracking Number and total |
| refused | `GET /api/staff/me` | `403 ACCESS_DENIED` |

The API accepts an account Order only for what is in the account's cart, so the line goes into the cart first. Every Bearer and public command used is exempt from CSRF.

The Product must exist: a missing one fails the journey. Each run leaves one User and one Order, delivered to the synthetic mobile `01000000057`; users are `t57-…` with a random `010…` mobile. Registration allows 20 attempts per address in 10 minutes, which bounds how often the journey can run.

## Output and exit code

One line per step, for example `order 201 - pass`. The first failure prints one `FAIL` line and exits `1`; a request without an answer shows `timeout` (10 seconds per request) or `unreachable` instead of a status. No token, password, mobile, Tracking Number or response body is printed, and an unexpected error prints a fixed line.

## Exports

- `parseJourneyArguments(args)`: the mode, the normalized origin and, for the journey, the expected fee; throws `usage` or `originRule`.
- `runHostedJourney(args, output, options)`: the command; returns the exit code. `options` injects `fetch`, the request timeout and, for `check`, the wait and the pause between tries.
- `usage`, `originRule`: the fixed error texts.

## Verification

[`tests/hostedJourney.test.ts`](../tests/hostedJourney.test.ts.md) (U-57-11 to U-57-13) with a mocked `fetch`. No automated test in the repository runs it against a real API.
