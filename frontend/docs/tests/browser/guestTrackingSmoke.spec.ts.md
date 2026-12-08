# `tests/browser/guestTrackingSmoke.spec.ts`

Source: [`../../../tests/browser/guestTrackingSmoke.spec.ts`](../../../tests/browser/guestTrackingSmoke.spec.ts)

Ticket 30 smoke **E2E-30-20**: the header **Track order** link opens `/track`; a guest Order placed through the API opens with its pair and shows its Tracking Number and total; a wrong password is the generic `401`. The body's duration is recorded as a test annotation, not asserted.

Tags: `@t30`, `@t30-T7`, `@smoke`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).
