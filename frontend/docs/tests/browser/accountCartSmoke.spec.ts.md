# `tests/browser/accountCartSmoke.spec.ts`

Source: [`../../../tests/browser/accountCartSmoke.spec.ts`](../../../tests/browser/accountCartSmoke.spec.ts)

Ticket 24 T7 smoke: one Product and one Customer. A guest adds 2 on the Product page and signs in; the guest key is removed, the API cart holds the line at `45.50` (`91.00`), `/cart` shows both amounts and the header counts 1; `GET /api/user/me/cart` without a token answers the bounded `401`. The timed body (after seeding) must take under 30 s.

Tags: `@t24`, `@t24-T7`, `@smoke`. Written test-first on 2026-12-05.
