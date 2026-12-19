# `browser/accountClosureSmoke.spec.ts`

Source: [`../../../tests/browser/accountClosureSmoke.spec.ts`](../../../tests/browser/accountClosureSmoke.spec.ts)

**E2E-46-20** (`@t46`, `@t46-T7`, `@smoke`), the browser half of the post-merge Sanity set with N-46-01 and `npm run probe`: a fresh Customer with one COD Order and one saved cart line requests closure and reloads (closing warning, one open item), opens `/checkout` directly (the closing message, **Place order** disabled, no placement request) and finds the Order in the Orders list. The duration is attached, not asserted. Sanity is e2e plan section 11.

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../../ticket-46-e2e.md)).
