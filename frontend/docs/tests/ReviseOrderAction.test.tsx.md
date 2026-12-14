# `tests/ReviseOrderAction.test.tsx`

Source: [source](<../../tests/ReviseOrderAction.test.tsx>).

## Purpose

Ticket 39 U-F2, through the staff Order detail: the **Reduce or remove** action's visibility (Placed, Confirmed and Ready for delivery; not Out for delivery or Cancelled; hidden at 20 revisions; secondary style); the dialog's inputs (numeric text inputs), intro, disabled Save, focus on the first quantity and no add or replace control; Keep order, Escape and Close sending nothing and returning focus; the new total and review-again text; Remove-all refusal; invalid quantities (`aria-invalid`, `aria-describedby`); the note error after blur and the 501/500 counter; the single `{version, changes, note}` request and the revised page ("Order revised.", tabs, totals); the busy state (one request for repeated submits, every control disabled, Escape ignored); a `400` staying open with focus on the first quantity, and its message cleared while Save is sent again and shown again on a second refusal; the Current tab shown again after a revision saved from Original; a `409` reload telling "went through" or the stale notice, with the changes matched by line when the page lists lines out of line order; and a lost answer whose reload tells "went through" (also when another revision followed this user's) or keeps the failure for an unchanged Order or a failed reload.
