# `tests/browser/guestOrdersSmoke.spec.ts`

Source: [`../../../tests/browser/guestOrdersSmoke.spec.ts`](../../../tests/browser/guestOrdersSmoke.spec.ts)

Ticket 44 T7 smoke **E2E-44-20**, part of the post-merge sanity set: two guest Orders and a Customer's Order share a fresh mobile; a Moderator signs in with the password, follows **Guest orders** from `/staff`, filters by the formatted mobile and sees exactly the two guest Orders newest first and not the Customer's; a Customer `ApiSession` gets `403 ACCESS_DENIED` and a call without a token `401 AUTHENTICATION_REQUIRED`. The body's duration is recorded as a test annotation, not asserted.

Tags: `@t44`, `@t44-T7`, `@smoke`. Written test-first on 2026-12-08: fails at its first positive control, `/staff` has no **Guest orders** link.

- 2026-12-08 review fixes: see the "Deviations while writing the specs" entry in [ticket-44-e2e.md](../../ticket-44-e2e.md) and the step comments in the spec.
