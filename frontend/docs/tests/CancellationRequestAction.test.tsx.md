# `tests/CancellationRequestAction.test.tsx`

Source: [source](<../../tests/CancellationRequestAction.test.tsx>).

## Purpose

Ticket 43 jsdom units (U-F2, U-F3) of [`CancellationRequestAction`](../src/staffOrders/CancellationRequestAction.tsx.md) through the staff Order detail, built on the C1 fixture: the header button on Out and Failed Orders without a request only; the dialog (intro, unselected "Who asked?" group, disabled Save, Back and Escape returning focus without a request); the note error after blur only (empty, 501 units, control character), none for a missing reason; one `POST {version, reason, note}` with the stripped note, busy state and double submit; `400`, `404` (Order not found, both commands) and other refusals (the page alert, not the dialog); `409` and lost answers (went through only for the same actor, reason and note); the card for open, Delivered and Returned requests (hint, outcome line, by-line, "Staff" for a former user, 20-note cap); the note dialog, its `400` and its lost-answer and `409` cases judged only on notes added since the card was shown (an identical earlier note is stale; a later note by another user does not hide this user's); and the header row with an open request (**Record return** alone, no History entry for the request, return recorded; **Arrange retry** and **Record return** only on a Failed Order with an open request).
