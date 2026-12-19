# `browser/accountClosureApi.spec.ts`

Source: [`../../../tests/browser/accountClosureApi.spec.ts`](../../../tests/browser/accountClosureApi.spec.ts)

**API-46-01 to API-46-03** (`@t46`, `@t46-T5`, Chrome only), the API contract through the real routes. API-46-01: the Active read twice with no table changing, the request, identical closing reads whose `requestedAt` equals the stored time at microsecond precision, a second request answering `409 ACCOUNT_CLOSING`, and the profile, address book and cart reporting `CLOSURE_REQUESTED` with their exact key sets (`profileKeys`, `addressKeys`, `accountCartKeys`), `no-store` and a request id. API-46-02: the denied paths (no, signed-out and non-Customer tokens), `415`, the 16 KiB limit, nine malformed bodies, the wrong and whitespace-only password (counted, one `CURRENT_PASSWORD_FAILED` row each), other methods (`PUT`, `PATCH`, `DELETE`) answering `403 ACCESS_DENIED` or `405` (no handler runs), the right password closing with no session revoked and a closing account answering `409` before any password check. API-46-03: a second session's profile, address and cart changes and an account placement all answer `409 ACCOUNT_CLOSING` with R1 unchanged while reads stay `200`, then a cancellation lowers the open count by one. Every refusal is paired with an accepted command or read.

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../../ticket-46-e2e.md)).

Ticket 47 change: API-46-02's final request is made with one Placed Order so it still waits (`openItems: 1`). Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).
