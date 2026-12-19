# `browser/accountClosureA11y.spec.ts`

Source: [`../../../tests/browser/accountClosureA11y.spec.ts`](../../../tests/browser/accountClosureA11y.spec.ts)

**E2E-46-21** (`@t46`, `@t46-T7`, `@a11y`, `@compat`): the request by keyboard only (Tab to **Close my account**, Enter), the labelled Password field, the required-password error linked by description with the field focused (B-UI2 focuses only for an empty password), the wrong-password error shown on the field and linked by description (no focus or announcement mechanism is pinned), the closing warning (found by `role="status"`, so the role is not asserted again) focused, **View them** reachable, 44 px targets, the amber focus ring and no horizontal overflow at 375 px (closure form and closing, profile, addresses, cart, checkout) and 1280 px (closure page).

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../../ticket-46-e2e.md)).
