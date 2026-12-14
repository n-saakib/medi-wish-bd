# `tests/browser/refundRecordA11y.spec.ts`

Source: [`../../../tests/browser/refundRecordA11y.spec.ts`](../../../tests/browser/refundRecordA11y.spec.ts)

Ticket 36 E2E-36-21 accessibility and layout ([`ticket-36-e2e.md`](../../ticket-36-e2e.md), recorded at T8). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t36`, `@t36-T7`, `@a11y`, `@compat`.

Keyboard-only record: Tab to **Record refund sent** with the amber ring, a dialog that traps focus with labelled fields, an invalid amount as an inline alert described by its field, Escape returning focus and sending nothing, the reference typed, Enter inside it keeping the dialog open with no request sent, and the primary pressed with Enter, a polite notice and the "Refunded" chip as text; 44 px targets; no horizontal overflow at 375 px (staff detail approved, dialog with an error and with the rest-closes line, Refunds to send, staff detail with three completed entries, account detail approved and refunded, guest tracking) and an intact 1280 px layout.

Each test reads Asia/Dhaka today with `dhakaDay()` (which refuses a start within five minutes of Dhaka midnight) and calls `assertSameDay()` last in its `finally`, so a crossing during the run fails as "crossed Asia/Dhaka midnight; rerun" (an environment block) instead of a stale-date assertion. The [`ticket-36-e2e.md`](../../ticket-36-e2e.md) link resolves once T8 records it.

The later steps open each detail with a fresh navigation (not a reload), because the page is not on that Order's detail when they start.

Written test-first on 2026-12-14; run against the built API and web server on 2026-12-14 and fixed where the test, not the feature, was wrong.
