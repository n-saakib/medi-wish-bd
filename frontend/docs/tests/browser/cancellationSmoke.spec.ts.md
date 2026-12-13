# `tests/browser/cancellationSmoke.spec.ts`

Source: [`../../../tests/browser/cancellationSmoke.spec.ts`](../../../tests/browser/cancellationSmoke.spec.ts)

Ticket 38 T7 smoke **E2E-38-20**, part of the post-merge Sanity set with N-38-01 and `npm run probe`: a fresh Customer cancels a Placed Order in the browser and reloads; another Customer's cancel is `404`; one customer `PLACED→CANCELLED` row; the Admin reads the default cutoff. The duration is attached, not asserted.

Tags: `@t38`, `@t38-T7`, `@smoke`. Written test-first on 2026-12-13 ([`ticket-38-e2e.md`](../../ticket-38-e2e.md)); it fails at its first positive control until the Ticket 38 implementation lands.
