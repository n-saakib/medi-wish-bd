# `tests/browser/guestTrackingA11y.spec.ts`

Source: [`../../../tests/browser/guestTrackingA11y.spec.ts`](../../../tests/browser/guestTrackingA11y.spec.ts)

Ticket 30 **E2E-30-21**: `/track` and the tracked Order work by keyboard alone (labels, Tab order, focus on the h1 or the alert, empty-submit field errors via `expectFieldError` pinned to `trackingNumberInvalid` and `passwordInvalid`), status as text, the disclosure opened from the keyboard; 44 px targets and no horizontal overflow at 320 and 1280 px (local `measure` helper).

Tags: `@t30`, `@t30-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).
