# `tests/browser/cancellationA11y.spec.ts`

Source: [`../../../tests/browser/cancellationA11y.spec.ts`](../../../tests/browser/cancellationA11y.spec.ts)

Ticket 38 T7 **E2E-38-21**: keyboard-only customer, guest and staff cancels (focus trapped, the X button and Escape each close the dialog, return focus to **Cancel order** and send nothing, Keep order focused first, labelled reason with an announced error), announced outcomes, status as text, 44 px targets for Keep order, the X button and the confirm, the cutoff radio group with arrow keys and a reachable Save, Change history as a keyboard `<details>` over a captioned table, 44 px targets, the amber focus ring, no horizontal overflow at 375 px (staff detail at 1280 px).

Tags: `@t38`, `@t38-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-13 ([`ticket-38-e2e.md`](../../ticket-38-e2e.md)); it fails at its first positive control until the Ticket 38 implementation lands.
