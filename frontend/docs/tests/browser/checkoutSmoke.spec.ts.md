# `tests/browser/checkoutSmoke.spec.ts`

Source: [`../../../tests/browser/checkoutSmoke.spec.ts`](../../../tests/browser/checkoutSmoke.spec.ts)

Ticket 25 T7 smoke **E2E-25-11**: a guest adds one Product, opens checkout from `/cart`, places a COD Order and sees its Tracking Number and password; one `orders` row exists. `POST /api/user/me/orders` without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED`. The timed body (after seeding) must take under 30 s.

Tags: `@t25`, `@t25-T7`, `@smoke`. Written test-first on 2026-12-06: fails at its first positive control, `/cart` has no **Checkout** link.
