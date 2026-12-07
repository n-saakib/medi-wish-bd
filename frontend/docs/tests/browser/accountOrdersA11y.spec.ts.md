# `tests/browser/accountOrdersA11y.spec.ts`

Source: [`../../../tests/browser/accountOrdersA11y.spec.ts`](../../../tests/browser/accountOrdersA11y.spec.ts)

Ticket 33 T7 accessibility and layout **E2E-33-21**. Keyboard only at 375 px: Tab to **My orders** on `/account` and Enter; the table has a caption and the Order, Status, Total headers; the row link's name is the Tracking Number and the status is the text "Placed"; Tab to the row and Enter; Tab to "Delivery and history" and Enter opens the delivery snapshot; Shift+Tab back to the **My orders** link and Enter. Each focused control shows the amber ring (`accentColour`). At 375 px and 1280 px: `expectTargets` (44 px) on the `/account` link, the row link, the details back link and summary, the not-found link and a failed load's Try again; no horizontal overflow for the list, the details with the disclosure open, the not-found view (heading focused) and the failure state (`role="alert"`); the Tracking Number on one line at 375 px. Customer E's empty state is checked at both widths with Start shopping.

Tags: `@t33`, `@t33-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-07: fails at its first positive control, no **My orders** link to Tab to.
