# `browser/revisionSmoke.spec.ts`

Source: [`../../../tests/browser/revisionSmoke.spec.ts`](../../../tests/browser/revisionSmoke.spec.ts)

Ticket 39 T7 smoke **E2E-39-20**, part of the post-merge Sanity set with N-39-01 and `npm run probe`: a fresh Moderator reduces a Customer's Placed `plain` x 3 Order to 2 in the browser and reloads; one revision record, the accepted snapshot unchanged. The duration is attached, not asserted.

Tags: `@t39`, `@t39-T7`, `@smoke`. Written test-first on 2026-12-13 ([`ticket-39-e2e.md`](../../ticket-39-e2e.md)); it fails at its first positive control until the Ticket 39 implementation lands.
