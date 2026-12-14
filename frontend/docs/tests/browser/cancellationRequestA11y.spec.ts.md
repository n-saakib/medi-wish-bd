# `browser/cancellationRequestA11y.spec.ts`

Source: [`../../../tests/browser/cancellationRequestA11y.spec.ts`](../../../tests/browser/cancellationRequestA11y.spec.ts)

Ticket 43 T7 accessibility and layout **E2E-43-21**: the request, the coordination note and **Record return** by keyboard only. The dialogs trap focus; Escape and **Back** return focus to the opener and send nothing (the request, note and return calls are counted); the "Who asked?" radio group is reached and changed by keys; the notes are labelled; a note error appears only after Tab leaves the note and is linked by its accessible description; notices are in polite status regions; the status, chip, warning and information line are conveyed by text. Targets are at least 44 px and the focus ring is the site's amber accent. There is no horizontal overflow at 375 px for the request dialog, the staff detail with the card and notes, the DeliveryPerson card with its chip and warning, and the customer and guest views with the information line, and none at 1280 px for the staff detail with the card, notes and History.

Tags: `@t43`, `@t43-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-14 ([`ticket-43-e2e.md`](../../ticket-43-e2e.md)); it fails at its first positive control until the Ticket 43 implementation lands.
