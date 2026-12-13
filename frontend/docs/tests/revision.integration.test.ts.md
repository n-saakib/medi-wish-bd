# `revision.integration.test.ts`

Source: [`../../tests/revision.integration.test.ts`](../../tests/revision.integration.test.ts)

**N-39-01**, Ticket 39's Node Sanity failure path against the real API in plain `fetch`. Harness-free: `POST /api/staff/orders/{id}/revise` on a random id without a Bearer token is the bounded `401 AUTHENTICATION_REQUIRED`. Under the harness (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`): a Customer's revise is `403 ACCESS_DENIED`; a Moderator's reduction of a quantity of 3 to 2 is `200` with `revision: 2`, `version` plus one and the line `quantity 2` / `originalQuantity 3`. Timeout 120 s. Written test-first on 2026-12-13.
