# `tests/browser/reportsA11y.spec.ts`

Source: [`tests/browser/reportsA11y.spec.ts`](../../../tests/browser/reportsA11y.spec.ts)

Ticket 50 E2E-50-21 and 22 ([`ticket-50-e2e.md`](../../ticket-50-e2e.md)). Helpers: [`reportsSupport.ts`](reportsSupport.ts.md). Tags: `@t50 @t50-T7`, plus `@a11y` or `@compat`.

Keyboard order and operation, labels, announcements, focus, 44 px targets; no horizontal overflow at 375 and 768 px, one row of tiles at 1280 px and 200 % text (emulated with the root font size). Zero, negative and 11-digit figures are stubbed.

Ticket 51 E2E-51-21 ([`ticket-51-e2e.md`](../../ticket-51-e2e.md)), tags `@t51 @t51-T7 @a11y`: **Download CSV** is disabled before totals, follows Refresh in the tab order (the page-wide tab walk starts from a freshly reloaded page, because the focus-ring step leaves focus on the button), works with Enter and Space, has the accessible name and a decorative icon, is busy while running, returns focus after success, shows a failure `role="alert"` with focus (the captured export was answered `500`), keeps 44 px targets and the amber ring, and the page-head row has no overflow at 375, 768 and 1280 px with the button right of Refresh.
