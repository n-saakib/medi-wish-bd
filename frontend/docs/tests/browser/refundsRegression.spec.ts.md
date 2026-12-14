# `tests/browser/refundsRegression.spec.ts`

Source: [`../../../tests/browser/refundsRegression.spec.ts`](../../../tests/browser/refundsRegression.spec.ts)

Ticket 35 E2E-35-10 to 15 ([`ticket-35-e2e.md`](../../ticket-35-e2e.md)). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t35`, `@t35-T6`, plus `@regression`, `@concurrency`, `@recovery` or `@security` per case.

Two tabs and repeats give one request (10); wrong owners, wrong roles, a regenerated guest password and a demoted Moderator decide nothing (11); a stale second staff page cannot decide again (12); double submit, lost answers and a stale page recover (13); reasons and log-secret amounts stay out of URLs, titles, storage, console and logs (14); staff who placed the Order see the line, not the action (15).

Written test-first on 2026-12-13 and run against the server the same day. E2E-35-11 signs L in with the default `/account` landing, and step (3) waits for K and D1 to leave `/sign-in`, so a bare `goto` cannot race the sign-in. Step (4) regenerates G's password at credential version 1 (a fresh guest Order's), not the Order version.

Ticket 36 (2026-12-14): E2E-35-15 step (4) now expects the reworded own-order line ("Another staff member must handle refunds on your own order.") and no **Record refund sent**.
