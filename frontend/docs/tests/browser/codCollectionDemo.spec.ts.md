# `tests/browser/codCollectionDemo.spec.ts`

Source: [`../../../tests/browser/codCollectionDemo.spec.ts`](../../../tests/browser/codCollectionDemo.spec.ts)

Ticket 42 E2E-42-30 demonstration ([`ticket-42-e2e.md`](../../ticket-42-e2e.md)). Helpers: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).

Tags: `@t42`, `@t42-T8`; skipped without `MEDI_WISH_DEMO_DIR`.

Implementation plan section 2 Demo steps 1-8 with synthetic users: delivered and nothing collected, the Cash to record tab, the record action, record and reload, a stale second tab, a mistaken record voided and recorded again with an excess and a note, wrong actors, states and bodies refused, and K and guest views unchanged with a clean API log. `MEDI_WISH_DEMO_DIR` must be an absolute path outside the repository; `steps.txt` per browser project holds the revision and fixed-phrase PASS lines (no Tracking Number, id, amount, note, reason, password, mobile, address or name).

Written test-first on 2026-12-10; not yet run against a server.

## Ticket 35

Step 6 passes explicit `refund` expectations: X's void leaves the mistake's excess request withdrawn, and the re-record with ৳4.00 excess adds a new pending excess request after it (D14, A7).
