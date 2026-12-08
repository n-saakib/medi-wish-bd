# `tests/browser/guestOrdersA11y.spec.ts`

Source: [`../../../tests/browser/guestOrdersA11y.spec.ts`](../../../tests/browser/guestOrdersA11y.spec.ts)

Ticket 44 T7 accessibility and layout **E2E-44-21**: 21 guest Orders under one mobile; at 375 px by keyboard only Tab to the **Guest orders** link, both labelled inputs, **Filter**, the pager, **Clear** and a row link, each with the amber focus ring (`accentColour`); the table has a caption and the column headers, status is text, and the results count is in an `aria-live` region. At 375 and 1280 px the 44 px targets (`expectTargets`) and no horizontal overflow (`horizontalOverflow`) for the list, a full filtered page, the empty state, an inline error linked by `aria-describedby` and a failed load (the failure is `role="alert"`); a wide table scrolls inside its wrapper.

Tags: `@t44`, `@t44-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-08: fails at its first positive control, `/staff` has no **Guest orders** link to Tab to.

- 2026-12-08 review fixes: see the "Deviations while writing the specs" entry in [ticket-44-e2e.md](../../ticket-44-e2e.md) and the step comments in the spec.
