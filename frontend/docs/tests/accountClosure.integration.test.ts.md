# `accountClosure.integration.test.ts`

Source: [`../../tests/accountClosure.integration.test.ts`](../../tests/accountClosure.integration.test.ts)

**N-46-01**, Ticket 46's Node Sanity failure path against the real API in plain `fetch`. Harness-free: `GET /api/user/me/closure` without a Bearer token is the bounded `401 AUTHENTICATION_REQUIRED`. Under the harness (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`): a Customer places one COD Order and requests closure (`200`, `CLOSURE_REQUESTED`, one open item, the three exact keys, `no-store`), a new account placement with the real expected total (the closing check, not a price mismatch, refuses it) is `409 ACCOUNT_CLOSING` and the Order history still answers `200` with the Order. The routes and body are inlined (no browser helper import). Timeout 120 s.

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../ticket-46-e2e.md)).
