# `src/staffOrders/ReviseOrderAction.tsx`

Source: [source](<../../../src/staffOrders/ReviseOrderAction.tsx>).

## Purpose

Ticket 39 (plan section 10.1): the staff **Reduce or remove** header action and dialog (Admin and Moderator, Placed, Confirmed or Ready for delivery, fewer than 20 revisions). The dialog has one numeric text input per line that still has units (`type="text" inputMode="numeric"`, as the cart quantity, so the mouse wheel scrolls the dialog rather than changing a quantity; labelled "New quantity for {product}", surrounding spaces ignored as in the cart, from 0 to the current quantity, default the current quantity) and the required agreement note (a `{count}/500` counter, checked as the server does through `noteProblem` and `javaStrip`; no `maxLength`, so an overflow shows as 501/500; the error shows after the field loses focus). A polite live region inside the dialog shows "New total {total} (was {was})" from the accepted unit prices and the fixed delivery fee, and "Flagged product changed: review needed again before dispatch." when a review-flagged line is lowered on an Order that has a review. Save is "Save revision v{n}" and stays disabled until at least one quantity is lowered, every quantity is valid, the note is valid and not every product is removed ("To remove every product, cancel the order instead."). Only lowered lines are sent, as `{version, changes: [{line, quantity}], note}` with the stripped note. Keep order, Close and Escape send nothing and return focus to the button; the dialog opens with focus on the first quantity, and everything is disabled while a request is in flight.

Outcomes go to [`StaffOrderDetail`](StaffOrderDetail.tsx.md) as a `ReviseOutcome`: `200` shows the revised detail with the polite "Order revised."; a `400` keeps the dialog open with "Check the quantities and note and try again." (cleared when Save is pressed again, so a second refusal is told again) and focuses the first quantity; a `409 STALE_UPDATE` or an uncertain failure reloads once, telling "Your revision went through." only when a revision entry newer than the page's revision is this user's with the same note and changes, matched by line rather than position (another user's revision may follow it), the stale notice for any other change, and the failure for an unchanged Order after a lost answer; a `404` is not found; other refusals show the mapped error.

## Verification

[`tests/ReviseOrderAction.test.tsx`](../../tests/ReviseOrderAction.test.tsx.md) (U-F2).

## Ticket 65

The new quantity of each line is a typed numeric field (`digitHandlers`) and the check reads `latinDigits`; the current quantity and amounts show in the active locale's digits.
