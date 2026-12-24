# `tests/accountClosure.test.ts`

Source: [`tests/accountClosure.test.ts`](../../tests/accountClosure.test.ts)

## Purpose

Unit tests (Ticket 46 U-F1) for [`src/lib/accountClosure.ts`](../src/lib/accountClosure.ts.md) with a recording `authenticatedFetch` and the `closureBody` fixture of [`fakeApi`](fakeApi.ts.md).

## Coverage

- `projectClosure` accepts an active and a closing view, with and without a request time, and rejects an extra key, an unknown state, a request time that is not a UTC instant, a negative, fractional or oversized count and `null`.
- `loadClosure` sends a bodiless `GET /api/user/me/closure`; `requestClosure` sends a `POST` with the JSON header and exactly the one-key body, untrimmed.
- A `400 CURRENT_PASSWORD_INVALID` refusal keeps its code and status on both calls; a `204` or a malformed `200` is refused.

## Ticket 47

`projectClosure` also accepts the `CLOSED` state (the immediate-completion answer `{ state: 'CLOSED', requestedAt, openItems: 0 }`), and an unknown state such as `CLOSING` is still rejected. Red until production accepts `CLOSED`. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
