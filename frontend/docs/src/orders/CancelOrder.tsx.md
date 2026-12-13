# `src/orders/CancelOrder.tsx`

Source: [source](<../../../src/orders/CancelOrder.tsx>).

## Purpose

Ticket 38 (plan section 10.2): the cancel control shared by the account Order details and the guest tracked view. `CancelOrder<T>({ option, send, reload, onOrder, focusHeading })`:

- `SELF_SERVICE` shows the secondary **Cancel order** button and its confirmation dialog (title, "This can't be undone.", **Keep order** with the initial focus, **Cancel order**; no refund wording); `SUPPORT` shows one support line (`orders.cancel.support`); `NONE` shows nothing.
- Escape and **Keep order** send nothing and return focus to the button; while a cancel is in flight both are disabled and the confirm button is disabled and `aria-busy`, so a double press sends one request.
- `send` posts without a version (D5). A `200` shows the cancelled Order, announces "Order cancelled." in one polite status region mounted with the Order, and focuses the heading. A `409 STALE_UPDATE` or an uncertain failure (`isUnknownOutcome`) reloads once: a cancelled Order says "Order cancelled."; a changed one shows the warning "This order changed. Check it and try again."; a lost answer that left the Order as it was shows the failure. Other refusals show the mapped error and keep the Order. `send` or `reload` answering null (a `404` or no guest access) lets the parent leave for Order not found or the track form.

## Verification

[`tests/CancelOrder.test.tsx`](../../tests/CancelOrder.test.tsx.md).
