# `src/staffOrders/ManualReviewSection.tsx`

Source: [`src/staffOrders/ManualReviewSection.tsx`](../../../src/staffOrders/ManualReviewSection.tsx)

## Purpose and behavior

`ManualReviewSection({order, username, primary, onOutcome})` is the **Manual review** card on `/staff/orders/{id}` (Ticket 37 plan §7, D18), rendered by [`StaffOrderDetail`](StaffOrderDetail.tsx.md) only while the review is pending and the Order is Placed or Confirmed.

- Card: heading "Manual review", one line of text, **Approve** (`btn-primary` when `primary`, else `btn-secondary`) and **Reject order** (`btn-danger-outline`).
- **Approve** opens a native modal dialog with title, body, **Keep reviewing** and **Approve**; it has no note field. **Reject order** opens one with a required reason textarea ("Reason (sent to the customer as written)"), a live `n/500` counter, **Keep order** and **Reject order** (`btn-danger`). Cancel buttons and Escape close the dialog, return focus to the opening button and send nothing.
- The reason is checked with [`noteProblem`](../lib/noteText.ts.md) before sending (empty, over 500 units after strip, or a control character other than line feed): the field gets `aria-invalid`, a `role=alert` error and focus, and nothing is sent. The field has no `maxLength`, so pasted text is never silently cut. The stripped reason is sent.
- One request per press: both buttons are disabled and Escape is ignored while it runs; a second press sends nothing. `approveStaffOrder`/`rejectStaffOrder` carry the shown `version`.
- Outcomes through `onOutcome({order?, notice?, failure?})`: `200` returns the new Order with `approved`/`rejected`. `409` reloads and reports `stale`. A `400` on reject keeps the dialog open with "Check the reason and try again." and focus on the field. An uncertain failure (no or invalid answer, `5xx`) reloads once: if the latest review entry is the signed-in user's decision of the attempted kind it reports `reviewWentThrough`; if the review is still pending it reports the failure (the detail offers **Try again**, which only reloads); otherwise `stale`. `404` reports the not-found view; `403` the failure. Nothing retries a decision and nothing is logged.

## Design deviations

The design's "Approve contents vN" and "Previous reviews" panel are not built: the button is **Approve** and past decisions appear in **History** (plan §7.5).

## Verification

[`tests/ManualReviewSection.test.tsx`](../../tests/ManualReviewSection.test.tsx.md) (U-F3); browser specs `manualReview*.spec.ts` ([ticket-37-e2e.md](../../ticket-37-e2e.md)).

## Ticket 40

The detail also renders the card on a pending **Ready for delivery** Order (pickup waits for the approval, OD10). There `primary` is true; on a Confirmed Order it is now false because **Mark ready for delivery** is the header's primary action.


## Ticket 39

A `revision` prop: above 1 the card's Approve button reads "Approve contents v{revision}" (D20); the dialog is unchanged.
