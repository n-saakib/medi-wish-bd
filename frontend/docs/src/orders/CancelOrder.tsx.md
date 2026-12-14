# `src/orders/CancelOrder.tsx`

Source: [source](<../../../src/orders/CancelOrder.tsx>).

## Purpose

Ticket 38 (plan section 10.2): the cancel control shared by the account Order details and the guest tracked view. `CancelOrder<T>({ option, send, reload, onOrder, focusHeading, children })`. It owns the cancel state and calls `children({ action, notices })`, so the Order view places the `action` (the button or the support line, `null` for `NONE`) in its header and the `notices` (the polite status region, the changed warning and the failure alert) below the header:

- `SELF_SERVICE` shows the secondary **Cancel order** button and its confirmation dialog (title, "This can't be undone.", **Keep order** with the initial focus, **Cancel order**, and the design's Close (X) `icon-btn` labelled `orders.cancel.close`, which does what **Keep order** does; no refund wording); `SUPPORT` shows one support line (`orders.cancel.support`); `NONE` shows nothing.
- Escape, Close and **Keep order** send nothing and return focus to the button. Focus moves (to the button, or to the heading after a cancel) only once the dialog has unmounted and its modal closed (`onClosed`, an effect event run in the dialog's cleanup): while the modal is open the page is inert and cannot take focus; while a cancel is in flight Keep order and Close are disabled and the confirm button is disabled and `aria-busy`, so a double press sends one request.
- `send` posts without a version (D5). A `200` shows the cancelled Order, announces "Order cancelled." in one polite status region mounted with the Order, and focuses the heading. A `409 STALE_UPDATE` or an uncertain failure (`isUnknownOutcome`) reloads once: a cancelled Order says "Order cancelled."; a changed one shows the warning "This order changed. Check it and try again."; a lost answer that left the Order as it was shows the failure. Other refusals show the mapped error and keep the Order. `send` or `reload` answering null (a `404` or no guest access) lets the parent leave for Order not found or the track form.

## Verification

[`tests/CancelOrder.test.tsx`](../../tests/CancelOrder.test.tsx.md).

## Ticket 43

Plan section 10.3 (C15). With the option `REQUESTED` the header `action` is null (no Cancel button and no support line) and `notices` shows one information alert, "We're trying to stop your parcel. We'll update you with what actually happens.", below the header row, for both the account details and the guest view. Verified by [`CancelOrder.test.tsx`](../../tests/CancelOrder.test.tsx.md) (U-F4).
