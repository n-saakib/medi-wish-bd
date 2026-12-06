# `tests/browser/accountCartA11y.spec.ts`

Source: [`../../../tests/browser/accountCartA11y.spec.ts`](../../../tests/browser/accountCartA11y.spec.ts)

Ticket 24 T7 accessibility and compatibility, in Chrome and Edge. The project has no axe helper.

- **Notices**: a capped, an unavailable and a price-change notice (long name and Sale Unit) fit at 320 px and 1280 px without horizontal scroll; all sit in the single polite `.cart-notices` region with no status role and no alert role; targets are at least 44 px.
- **Alerts** (`@outage`): `mergeFailed` and `loadFailed` use the alert role; **Try again** is reached with Tab, shows the focus ring and works with Enter; a failed update keeps focus on its control.
- **Closing** (`@cross-11-24`): the stepper and **Remove** expose `aria-disabled="true"`, keep their names and size, do nothing on Enter or Space and send no request; the reason is visible text.
- **Busy Add**: while the cart read is held **Add** is disabled with `aria-busy` and keeps its name, on a card and on the Product page; afterwards it works by keyboard.
- **Focus after Remove** in account mode: next **Remove**, else the previous one, else the empty heading.
- **Guest prompt**: the "Sign in" link is a 44 px keyboard target with the focus ring at 320 px; an empty guest cart shows no prompt.
- **Blocked `sessionStorage`** (`@compat`): signed in, the account cart works fully with no page error; as a guest, the in-memory cart is merged at sign-in when reached by client-side navigation, exactly once.

Tags: `@t24`, `@t24-T7`, `@a11y`. Written test-first on 2026-12-05.

Ticket 25 (`@cross-24-25`, added 2026-12-06): the notices test also requires the **Checkout** link to be a 44 px target at both widths; the closing test sees the link while the account is active and none once the closing alert shows. Fail until Ticket 25 adds the link.
