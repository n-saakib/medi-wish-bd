# `tests/CancellationRequestAction.test.tsx`

Source: [source](<../../tests/CancellationRequestAction.test.tsx>).

## Purpose

Ticket 43 jsdom units (U-F2, U-F3) of [`CancellationRequestAction`](../src/staffOrders/CancellationRequestAction.tsx.md) through the staff Order detail, built on the C1 fixture:

- the header button on a Failed Order without a request and not on a Delivered one;
- the dialog (intro, unselected "Who asked?" group, disabled Save, Back and Escape returning focus without a request) and the note error after blur only;
- one `POST {version, reason, note}` with the stripped note, the busy state, double submit, Escape and a browser close while it is held;
- a `400` on each command with its own message, Order not found on a `404`, and another refusal on the page;
- `409` and lost answers to both commands, judged on the actor, reason and note (a note command counts only notes added since the card was shown);
- the card while open and after delivery, the 20-note cap, the note dialog, and the hidden buttons during a **Try again** reload;
- the header row with an open request: **Record return** alone on Out for delivery (recorded from there), **Arrange retry** and **Record return** on a Failed Order, with a former actor shown as Staff and the label of the store-caused reason.
