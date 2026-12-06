# `tests/browser/cartA11y.spec.ts`

Source: [`../../../tests/browser/cartA11y.spec.ts`](../../../tests/browser/cartA11y.spec.ts)

Ticket 23 T7 accessibility and compatibility (the plan gives these no test ids):

- At 320 px, after **Add** on home, category and search cards: no horizontal scroll, the stepper inside its card, 44×44 targets.
- Keyboard-only add on the three card surfaces and the Product page; focus ring on Add; focus to **Increase** after Add and back to **Add** when − removes the line; the card's polite live region announces the add and has no `role="status"`.
- Focus after Remove on `/cart`: the next line's Remove, else the previous one's, else the empty-state heading.
- A failed quote is a `role="alert"`; **Try again** has a focus ring; 44 px targets.
- `/cart` summary below the lines at 320 px and beside them at 1280 px.
- The header cart link shows visible "Cart" text on home, `/cart`, the Product page and the root 404 page, and the text still has a real width at 320 px (never icon-only); the `Account` navigation name still matches. Inputs and buttons are used only after React hydrated them.
- `@compat`: with `sessionStorage` blocked the visitor can still add within the page, without a page error.

Tags: `@t23`, `@t23-T7`, `@a11y`. Written test-first on 2026-12-04: fails on the missing Add button or header cart link.

Ticket 25 (`@cross-23-25`, added 2026-12-06): the summary-layout test also checks, at both widths, that the **Checkout** link is a 44 px target reached by Tab with the focus ring. Fails until Ticket 25 adds the link.
