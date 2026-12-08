# `tests/browser/staffOrdersSmoke.spec.ts`

Source: [`../../../tests/browser/staffOrdersSmoke.spec.ts`](../../../tests/browser/staffOrdersSmoke.spec.ts)

Ticket 34 T7 smoke **E2E-34-20**, part of the post-merge sanity set: an API guest Order; a Moderator signs in with the password, follows **Orders** from `/staff`, shows the row with `showRow` (on the page `findInQueue` reports) and its total, opens it (the checked detail answer, Tracking Number and total), confirms in the dialog and reloads to "Confirmed" with no Confirm control. A Customer `ApiSession` reading the queue gets `403 ACCESS_DENIED` and a call without a token `401 AUTHENTICATION_REQUIRED`, both bounded, `no-store` and correlated by `X-Request-ID`. The body's duration is recorded as a test annotation, not asserted.

Tags: `@t34`, `@t34-T7`, `@smoke`. Written test-first on 2026-12-08: fails at its first positive control, `/staff` has no **Orders** link.
