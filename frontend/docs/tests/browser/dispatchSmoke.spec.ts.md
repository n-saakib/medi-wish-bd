# `tests/browser/dispatchSmoke.spec.ts`

Source: [`../../../tests/browser/dispatchSmoke.spec.ts`](../../../tests/browser/dispatchSmoke.spec.ts)

Ticket 40 T7 smoke **E2E-40-20**, part of the post-merge sanity set ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)): a plain Order placed and confirmed through the API; a Moderator marks it ready for D1 in the browser; D1 picks it up and finds it under **On the way** after reload; D2's API pickup is `404`; one pickup status row by D1. The duration is attached to the report, not asserted.

Tags: `@t40`, `@t40-T7`, `@smoke`. Written test-first on 2026-12-09.

Ticket 41 (2026-12-10): D1 selects **Ready to pick up** before the pickup and reloads onto **To deliver**.
