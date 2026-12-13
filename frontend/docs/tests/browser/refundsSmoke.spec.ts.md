# `tests/browser/refundsSmoke.spec.ts`

Source: [`../../../tests/browser/refundsSmoke.spec.ts`](../../../tests/browser/refundsSmoke.spec.ts)

Ticket 35 E2E-35-20 smoke (Sanity) ([`ticket-35-e2e.md`](../../ticket-35-e2e.md)). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t35`, `@t35-T7`, `@smoke`.

K asks for a refund on a collected Order, M approves it in the browser and K reloads: "Refund approved ... not sent yet" with the Paid row, never "Refunded"; D1 review is `403`; one row approved by M; the collected money is unchanged. The duration is attached to the report, not asserted.

Written test-first on 2026-12-13; not yet run against a server.
