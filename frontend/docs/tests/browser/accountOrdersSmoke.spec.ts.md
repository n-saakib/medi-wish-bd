# `tests/browser/accountOrdersSmoke.spec.ts`

Source: [`../../../tests/browser/accountOrdersSmoke.spec.ts`](../../../tests/browser/accountOrdersSmoke.spec.ts)

Ticket 33 T7 smoke **E2E-33-20**: an API-seeded Customer with one Order signs in, opens **My orders** from `/account` and the row's details; both show the Tracking Number and total. `GET /api/user/me/orders` without a Bearer token answers the bounded `401 AUTHENTICATION_REQUIRED` with `no-store` and `X-Request-ID`. The body's duration is recorded as a test annotation, not asserted.

Tags: `@t33`, `@t33-T7`, `@smoke`. Written test-first on 2026-12-07: fails at its first positive control, `/account` has no **My orders** link.
