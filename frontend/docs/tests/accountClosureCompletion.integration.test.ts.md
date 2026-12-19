# `accountClosureCompletion.integration.test.ts`

Source: [`../../tests/accountClosureCompletion.integration.test.ts`](../../tests/accountClosureCompletion.integration.test.ts)

**N-47-01**, Ticket 47's Node Sanity failure path against the real API in plain `fetch`. Harness-free: `GET /api/user/me/closure` without a Bearer token is the bounded `401 AUTHENTICATION_REQUIRED`. Under the harness (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`): a fresh Customer with no Orders requests closure and the closure completes at once (`200`, `CLOSED`, `openItems` 0, the three exact keys, `no-store`); signing in with the same password is the bounded `401 AUTHENTICATION_FAILED`; a second fresh Customer (username prefix `closectl`: registration allows at most 20 characters) reads its progress (`200`, `ACTIVE`, `requestedAt` null) as the positive control. Needs no sweep. The routes and bodies are inlined (no browser helper import). Timeout 120 s.

Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
