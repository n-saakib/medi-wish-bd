# `tests/browser/refundRecordSmoke.spec.ts`

Source: [`../../../tests/browser/refundRecordSmoke.spec.ts`](../../../tests/browser/refundRecordSmoke.spec.ts)

Ticket 36 E2E-36-20 smoke (Sanity) ([`ticket-36-e2e.md`](../../ticket-36-e2e.md), recorded at T8). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t36`, `@t36-T7`, `@smoke`.

M records an approved refund of P in the browser and reloads (the record persists, the button is gone); K reloads and reads "Refunded ... P" with the Refunded row; the same body sent again is `409`; one Refund by M; the collected money is unchanged. The duration is attached to the report, not asserted.

Each test reads Asia/Dhaka today with `dhakaDay()` (which refuses a start within five minutes of Dhaka midnight) and calls `assertSameDay()` last in its `finally`, so a crossing during the run fails as "crossed Asia/Dhaka midnight; rerun" (an environment block) instead of a stale-date assertion. The [`ticket-36-e2e.md`](../../ticket-36-e2e.md) link resolves once T8 records it.

Written test-first on 2026-12-14; not yet run against a server (the feature does not exist yet).
