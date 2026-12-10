# `tests/browser/codCollectionSmoke.spec.ts`

Source: [`../../../tests/browser/codCollectionSmoke.spec.ts`](../../../tests/browser/codCollectionSmoke.spec.ts)

Ticket 42 E2E-42-20 smoke (Sanity) ([`ticket-42-e2e.md`](../../ticket-42-e2e.md)). Helpers: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).

Tags: `@t42`, `@t42-T7`, `@smoke`.

M opens a delivered Order, records the prefilled amount (the total, so no note) and reloads: "COD · collected" with the amount; D1's record and void are `403`; one row by M; the status is still Delivered. The duration is attached to the report, not asserted.

Written test-first on 2026-12-10; not yet run against a server.
