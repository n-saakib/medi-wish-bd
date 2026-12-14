# `browser/cancellationRequestSmoke.spec.ts`

Source: [`../../../tests/browser/cancellationRequestSmoke.spec.ts`](../../../tests/browser/cancellationRequestSmoke.spec.ts)

Ticket 43 T7 smoke **E2E-43-20**, part of the post-merge Sanity set with N-43-01 and `npm run probe`: a fresh Moderator records a Cancellation Request on a Customer's Out Order in the browser and reloads (the open card, still Out for delivery), presses **Record return** and reloads. The Order is Returned with the card's outcome line, the request has one row and no note rows, the status history ends Out for delivery to Returned by the Moderator, and no refund request exists. The `403` failure path belongs to N-43-01. The duration is attached, not asserted.

Tags: `@t43`, `@t43-T7`, `@smoke`. Written test-first on 2026-12-14 ([`ticket-43-e2e.md`](../../ticket-43-e2e.md)); it fails at its first positive control until the Ticket 43 implementation lands.
