# `tests/browser/refundRecordDemo.spec.ts`

Source: [`../../../tests/browser/refundRecordDemo.spec.ts`](../../../tests/browser/refundRecordDemo.spec.ts)

Ticket 36 E2E-36-30 opt-in demonstration ([`ticket-36-e2e.md`](../../ticket-36-e2e.md), recorded at T8). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t36`, `@t36-T8`.

Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository. Runs implementation plan section 2 demo steps 1-8 with synthetic users: approval, **Refunds to send**, a record dated yesterday (the collection is moved back three days), what the customer and staff read, a stale second tab, a second cycle recorded short with a note, the `REFUND_COMPLETED` notices and a failed send that leaves both Refunds unchanged. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases, never a Tracking Number, id, amount, reference, note, password, mobile, address or name.

Each test reads Asia/Dhaka today with `dhakaDay()` (which refuses a start within five minutes of Dhaka midnight) and calls `assertSameDay()` last in its `finally`, so a crossing during the run fails as "crossed Asia/Dhaka midnight; rerun" (an environment block) instead of a stale-date assertion. The [`ticket-36-e2e.md`](../../ticket-36-e2e.md) link resolves once T8 records it.

Void lines live inside the collapsed Payment disclosure, so each check opens it first (`collectionUi(page).openPayment()`).

Written test-first on 2026-12-14; not yet run against a server.
