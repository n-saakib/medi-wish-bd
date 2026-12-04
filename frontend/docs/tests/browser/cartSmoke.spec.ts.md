# `tests/browser/cartSmoke.spec.ts`

Source: [`../../../tests/browser/cartSmoke.spec.ts`](../../../tests/browser/cartSmoke.spec.ts)

Ticket 23 T7 smoke: a seeded Product's page → **Add to cart** → header count 1 → `/cart` shows it at the API price; a `quantity: 0` quote answers the bounded 400. The timed body (after seeding) must take under 30 s.

Tags: `@t23`, `@t23-T7`, `@smoke`. Written test-first on 2026-12-04: fails on the missing Add to cart button.
