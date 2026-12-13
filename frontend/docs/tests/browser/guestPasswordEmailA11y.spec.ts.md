# `tests/browser/guestPasswordEmailA11y.spec.ts`

Source: [`../../../tests/browser/guestPasswordEmailA11y.spec.ts`](../../../tests/browser/guestPasswordEmailA11y.spec.ts)

Ticket 32 **E2E-32-21** (`@t32`, `@t32-T7`, `@a11y`, `@compat`), at 375 px and 1280 px: the checkout **Email (optional)** field with its label, type, autocomplete and linked error; **Email it to me** reached by Tab on the placed view with announced, text-based outcomes; on `/admin/settings` the labelled guest-password-email checkbox with its help, **Save** by keyboard, the announced saved status and the focus ring; 44 px targets and no horizontal overflow. At 1280 px the email action is in the first view.

Ticket 38 (2026-12-13): the cutoff card and its Change history come first on the settings page (implementation plan §10.1), so this card starts below the 800 px first view. At 1280 px the check is now that **Save cutoff** (the first card's primary action) is in the first view and that this card's checkbox and **Save** fit in one view. Case content: [`ticket-32-e2e.md`](../../ticket-32-e2e.md).
