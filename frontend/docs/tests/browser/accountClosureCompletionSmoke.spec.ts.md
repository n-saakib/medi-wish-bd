# `browser/accountClosureCompletionSmoke.spec.ts`

Source: [`../../../tests/browser/accountClosureCompletionSmoke.spec.ts`](../../../tests/browser/accountClosureCompletionSmoke.spec.ts)

**E2E-47-20** (`@t47`, `@t47-T7`, `@smoke`, `@cross-46-47`), the browser half of the post-merge Sanity set with N-47-01 and `npm run probe`: a fresh Customer with no Orders signs in, follows **Close account**, enters the password and closes (`200 CLOSED`, `openItems` 0), lands on `/` with the closed notice, and a new sign-in with the same password shows the generic refusal (`errors.authenticationFailed`, the failure path). The stored state is `CLOSED`. The duration is attached, not asserted. Needs no sweep. Sanity is e2e plan section 11.

Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).
