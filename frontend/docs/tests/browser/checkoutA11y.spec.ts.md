# `tests/browser/checkoutA11y.spec.ts`

Source: [`../../../tests/browser/checkoutA11y.spec.ts`](../../../tests/browser/checkoutA11y.spec.ts)

Ticket 25 T7 accessibility and layout **E2E-25-12**: a keyboard-only guest checkout at 320 px. Every field is labelled, the address placeholder and the mobile `inputmode` are set, Tab runs Name → Mobile → Address → City to **Place order** with amber focus rings; a blank submit marks and focuses the first field and is announced in a live region; placing with Enter moves focus to "Order placed"; the two Copy buttons are 44 px targets reachable by Tab, and the shown-once text is visible. Nothing scrolls sideways at 320 px or 1280 px, for the form, its error state and the confirmation.

Tags: `@t25`, `@t25-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-06: fails at its first positive control, `/cart` has no **Checkout** link.
