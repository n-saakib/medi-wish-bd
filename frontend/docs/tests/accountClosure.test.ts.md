# `tests/accountClosure.test.ts`

Source: [`tests/accountClosure.test.ts`](../../tests/accountClosure.test.ts)

## Purpose

Unit tests (Ticket 46 U-F1) for [`src/lib/accountClosure.ts`](../src/lib/accountClosure.ts.md) with a recording `authenticatedFetch` and the `closureBody` fixture of [`fakeApi`](fakeApi.ts.md).

## Coverage

- `projectClosure` accepts an active and a closing view, with and without a request time, and rejects a missing or extra key, an unknown or lower-case state, a request time that is not a UTC instant, a negative, fractional, oversized, string or null count, an array and `null`.
- `loadClosure` sends a bodiless `GET /api/user/me/closure`; `requestClosure` sends a `POST` with the JSON header and exactly the one-key body, untrimmed.
- Bounded errors (`CURRENT_PASSWORD_INVALID`, `INVALID_REQUEST`, `AUTHENTICATION_REQUIRED`, `ACCESS_DENIED`, `ACCOUNT_CLOSING`, `TOO_MANY_ATTEMPTS`, `INTERNAL_ERROR`) keep their code and status; a `204` or a malformed `200` is refused; a network failure stays `REQUEST_FAILED`.
