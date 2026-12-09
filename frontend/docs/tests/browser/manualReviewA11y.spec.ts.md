# `tests/browser/manualReviewA11y.spec.ts`

Source: [`../../../tests/browser/manualReviewA11y.spec.ts`](../../../tests/browser/manualReviewA11y.spec.ts)

Ticket 37 T7 accessibility and layout **E2E-37-21**. At 375 px by keyboard only: Tab to **Approve** (amber focus ring), Enter opens the dialog, focus moves in and is trapped (after each Tab and Shift+Tab the focused element is inside the dialog; the document body does not count), the approve dialog has no text field, Escape closes it, returns focus and sends nothing; a keyboard approval is announced politely. The reject dialog labels its field "Reason (sent to the customer as written)", shows the n/500 counter, announces the empty-reason error with focus on the field and sends nothing; Escape returns focus; a typed reason rejects by keyboard. Review and status are text, not colour alone.

At 375 px and 1280 px: 44 px targets (`expectTargets`) and no horizontal overflow for the Review tab, the card, both dialogs (whose cancel buttons send nothing), a rejected guest Order on `/track/order` (tracked from `/track` at each width), a rejected account Order (its owner's sign-in awaited on `/account`) on `/account/orders/{id}`, the Review tab's empty state (layout only: the next Review answer's body is replaced with an empty page, keeping its headers) and its failure state (`holdNext` → fail, announced by `role="alert"`).

Tags: `@t37`, `@t37-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-09: fails at its first positive control, no **Approve** on the staff detail.
