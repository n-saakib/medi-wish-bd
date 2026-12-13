# `tests/ReviseOrderAction.test.tsx`

Source: [source](<../../tests/ReviseOrderAction.test.tsx>).

## Purpose

Ticket 39 U-F3, through the staff Order detail: the **Reduce or remove** action's visibility (Placed, Confirmed, not Cancelled, hidden at 20 revisions, secondary style); the dialog's inputs, intro and disabled Save; Keep order, Escape and Close sending nothing and returning focus; the new total and review-again text; Remove-all refusal; invalid quantities (`aria-invalid`, `aria-describedby`); the note error after blur and the 501/500 counter; the single `{version, changes, note}` request and the revised page ("Order revised.", tabs, totals); a `400` staying open; and a `409` reload telling "went through" or the stale notice.
