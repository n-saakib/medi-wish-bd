# `tests/CancelOrder.test.tsx`

Source: [source](<../../tests/CancelOrder.test.tsx>).

## Purpose

Ticket 38 mounted jsdom units (U-F4) of [`CancelOrder`](../src/orders/CancelOrder.tsx.md) through the account Order details and the guest tracked view: the button, support line or nothing per option; the control beside the status chip (inside `.row-between > .row`) with no wrapper for `NONE`, and the outcome notice below the header, on both the account and the guest view; the dialog with **Keep order** focused and Keep, Close (X, disabled while a cancel is in flight) and Escape sending nothing; one empty-object `POST` while the confirm button is disabled; the cancelled Order with one polite notice and the heading focused; a `409` or a server failure reloading once and telling cancelled or changed, also after a lost answer that did cancel, and a lost answer that changed nothing kept as a failure; other refusals; a `404`; and the guest CSRF header, credentials and `401` back to the track form with the notice to enter the Tracking Number and password again.

## Ticket 43

U-F4: `REQUESTED` shows no Cancel button and no support line, and one information alert below the header in the account details; `SUPPORT` keeps its line (the option table above). The guest view uses the same shared components.
