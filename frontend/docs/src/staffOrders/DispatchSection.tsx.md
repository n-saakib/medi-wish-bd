# `src/staffOrders/DispatchSection.tsx`

Source: [`src/staffOrders/DispatchSection.tsx`](../../../src/staffOrders/DispatchSection.tsx)

## Purpose and behavior

Ticket 40 staff dispatch controls on `/staff/orders/{id}` (plan §10.1), rendered by [`StaffOrderDetail`](StaffOrderDetail.tsx.md).

- `MarkReadyAction`: the header's primary **Mark ready for delivery** on a Confirmed Order. Its dialog ("Mark ready for delivery?") holds the required **Delivery person** select, so there is no separate assign step.
- `DeliveryPersonCard`: the **Delivery person** card with the assignee's username or "Not assigned". While Ready for delivery it adds the secondary **Change delivery person** (no unassign) and, when the assignee can no longer deliver, the warning "This person can no longer deliver. Choose someone else." Out for delivery or cancelled: username only. `locked` hides the change control while a reload runs.
- The shared dialog reads `GET /api/staff/delivery-people` when it opens; the change dialog leaves out the current assignee. The select is `required` with an empty "Choose…" option, so the browser blocks an empty submit. An empty list shows who can fix it and a failed read shows the error; neither can be submitted. Back and Escape send nothing and return focus to the opener.
- One request per press (`markReadyForDelivery` / `changeDeliveryPerson` with the shown version); while it runs both buttons are disabled and Escape or a browser `close` is ignored.
- `onStart` is called when a command begins; the page clears its last notice and failure so a repeated identical outcome is announced and focused again.
- Outcomes through `onOutcome({order?, notice?, failure?})`: `200` → `ready`/`changed`; `409` → reload and `stale`; `404` → not found; another refusal → failure. An uncertain failure (no or invalid answer, `5xx`) reloads once: an unchanged version keeps the failure (**Try again** only reloads); this user's Ready entry, or last assignment to the chosen person, reports `dispatchWentThrough`; anything else is `stale`.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx.md) (Ticket 40 U-F3); browser specs `dispatch*.spec.ts` ([ticket-40-e2e.md](../../ticket-40-e2e.md)).

## Ticket 41

- `FailedDeliveryActions` (header, Failed delivery Order, hidden while a reload runs): **Arrange retry** (primary) and **Record return** (secondary), each opening the delivery-person dialog in `retry` or `return` mode with its own focus return.
- Retry mode lists every eligible delivery person and preselects the current assignee when eligible; **Send out again** posts `{version, deliveryPersonId}` to `…/retry` ("Order sent out again."). Return mode has no people load and no field, only the warning that it does not refund or restock; **Record return** posts `{version}` to `…/returned` ("Return recorded.").
- `DeliveryPersonCard`: a **Last attempt failed · time · “note”** line while Failed; the warning "This person can no longer deliver. Choose someone else." for Ready or Failed with an ineligible assignee; for Out for delivery with an ineligible assignee the warning "This person can no longer deliver." and a secondary **Record failed attempt** (OD3) that opens the shared note dialog with the hint "The next delivery person sees this note." (`POST …/failed` `{version, note}`, "Failed attempt recorded."). An eligible Out assignee shows neither.
- Lost answers are judged by the reloaded History: the last entry has the target status with this user as actor gives `dispatchWentThrough`; an unchanged version keeps the failure; anything else is `stale`. A `409` reloads with `stale`; a `400` on the failed command keeps its dialog open.

Verified by [`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx.md) (U-F4).

## Ticket 43

Plan section 10.1 (C13). **Record return** moves into the exported `RecordReturnAction` (own dialog state and focus return), used by `FailedDeliveryActions` (**Arrange retry**, then **Record return**) and by the staff detail header of an Out for delivery Order that has an open Cancellation Request. Verified by [`DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx.md) (U-F3).
