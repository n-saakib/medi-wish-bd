# `tests/browser/guestPasswordA11y.spec.ts`

Source: [`../../../tests/browser/guestPasswordA11y.spec.ts`](../../../tests/browser/guestPasswordA11y.spec.ts)

Ticket 45 accessibility and layout **E2E-45-21** (`@t45-T7`): the section and dialog by keyboard only at 375 px (first field focused on open, focus trap, Escape returning focus, three inline errors linked by `aria-describedby`, focus on the secret heading, **Copy** and **Done**), labels and legends, the focus ring, 44 px targets, and no page-level horizontal overflow at 375 px and 1280 px.

Written test-first on 2026-12-08; contract, cases and commands: [ticket-45-e2e.md](../../ticket-45-e2e.md). No password, note, mobile or Tracking Number is written to a title or message.
