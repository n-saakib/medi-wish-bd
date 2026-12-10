# `tests/CustomerMessages.test.tsx`

Source: [`tests/CustomerMessages.test.tsx`](../../tests/CustomerMessages.test.tsx)

Component tests of [`CustomerMessages.tsx`](../src/staffOrders/CustomerMessages.tsx.md) through a small harness: no alert for sending, sent or followed-up messages; single, several and uncertain wording with the delivery mobile; the generic event label; **Mark followed up** posting exactly the open pairs, disabled while saving, alert removed with focus on the summary; a still-open newer failure keeping the alert and focus, even after a later read clears it; a late read never restoring followed-up messages; only known event types posted and no button when only an unknown type is open; save errors, cleared when the open count changes; no resend control; the collapsed section's lines, reasons, deleted-staff wording, empty and loading states, and the failed read with **Try again** moving focus to the summary.
