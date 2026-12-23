# `tests/CollectionSection.test.tsx`

Source: [`tests/CollectionSection.test.tsx`](../../tests/CollectionSection.test.tsx)

Ticket 42 U-F3 jsdom tests of [`CollectionSection`](../src/staffOrders/CollectionSection.tsx.md) through the staff Order detail (synthetic fixtures, a fake session and a scripted API; no server).

- Record: the primary action only for a Delivered, not collected Order; prefills (Order total, Delivered minute, pickup `min`, "Bangladesh time"); an inline alert and no request for a three-decimal amount (the other refused formats are rows of [`staffOrders.test.ts`](staffOrders.test.ts.md)), a missing, early and future time (a time three minutes ahead of the browser clock is still sent), a note with a control character (500 at most); the difference hint (no live region; referenced by `aria-describedby` only while shown) and the live Note (optional) and (required) label with `aria-required`; blank notes sent as null for an equal amount; the explanation required for a differing amount and cleared when it is equal again; the exact request body; the polite notice and heading focus on success; a `400`, `403`, `5xx` and lost answer keeping the dialog and inputs with focus on the amount, and a second press sending again after the lost answer; one request while pending, with Escape and a browser close not closing the dialog; `409` stale, a `409` whose reload fails closing the dialog with the page alert and **Try again**, `404` not found; lost answers (went through or stale), and a `500` and an unreadable answer judged the same way; Back and Escape returning focus.
- Void: the reason required (empty and control characters), exact body, the notice and the Record action returning; kept failures with focus on the reason, lost answers (own newest void only, by list order even when its `voidedAt` is earlier), pending (a browser close does not close the dialog) and focus return.
- `PaymentDetails`: not collected figures and chip, the active entry line and note, shortfall and excess rows, Earlier records lines, a deleted user shown as Staff, and `locked` hiding **Void collection**.

After the merge with Ticket 52, `mount` answers the page's customer-messages read with an Order without messages and keeps it out of `requests`, as `DispatchSection.test.tsx` does.

After the merge with Ticket 38, the `event` history fixture carries `byCustomer: false`, which the staff detail projection now requires.

## Ticket 35

`withCollections` carries the refund keys through `refundFields`, and a new test shows the muted "Void isn't available…" line instead of **Void collection** while a refund is approved or completed, and keeps the button for a pending request.

## Ticket 36

The refund entry fixture carries `refund: null`; the void line is pinned to "Void isn't available because a refund was recorded against this cash." for a completed refund, which also wins over an approved one.

## Ticket 43

The Out for delivery page-button pin is now `['Record cancellation request']`.
