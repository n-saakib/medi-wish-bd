# `tests/browser/codCollectionA11y.spec.ts`

Source: [`../../../tests/browser/codCollectionA11y.spec.ts`](../../../tests/browser/codCollectionA11y.spec.ts)

Ticket 42 E2E-42-21 accessibility and layout ([`ticket-42-e2e.md`](../../ticket-42-e2e.md)). Helpers: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).

Tags: `@t42`, `@t42-T7`, `@a11y`, `@compat`.

Keyboard-only record and void (the Cash to record tab, where P's row is asserted on the page the API reports and opened with Tab and Enter; the Payment disclosure; both dialogs with trapped focus, the amount field reached with Tab; up to 12 Tab presses to reach the note and the reason, because Chrome's `datetime-local` input has several Tab stops); the labelled fields and the "Bangladesh time" hint; the note label switching to required with `aria-required`; errors as alerts described by their field; Escape returning focus and sending nothing; results announced politely; state as text; 44 px targets; the amber focus ring; no horizontal overflow at 375 px (and 1280 px layout) for the detail, both dialogs with errors, the collected detail with Earlier records and the Cash to record tab.

Written test-first on 2026-12-10; not yet run against a server.
