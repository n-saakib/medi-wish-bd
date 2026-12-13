# `src/staffOrders/CancelOrderAction.tsx`

Source: [source](<../../../src/staffOrders/CancelOrderAction.tsx>).

## Purpose

Ticket 38 (plan section 10.3): the staff **Cancel order** header action and dialog (Admin and Moderator, Placed, Confirmed or Ready for delivery). The dialog asks for a required reason (a textarea with a `{count}/500` counter, checked as the server does through `noteProblem` and `javaStrip`; no `maxLength`, so an overflow shows as 501/500) and sends `{ version, reason }` once with the stripped reason. An invalid reason sends nothing and shows its inline error (`aria-invalid`, `aria-describedby`); Keep order and Escape send nothing and return focus to the button; both and the field are disabled while a request is in flight.

Outcomes go to [`StaffOrderDetail`](StaffOrderDetail.tsx.md) as a `CancelOutcome`: `200` shows the Cancelled detail with the polite "Order cancelled."; a `409 STALE_UPDATE` or an uncertain failure reloads once, telling "Your cancellation went through." when the last History entry is this user's cancellation, the existing stale notice for any other change, and the failure for an unchanged Order after a lost answer; a `404` is not found; a `400` keeps the dialog open with `invalidReason`; other refusals show the mapped error.

## Verification

[`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md) (U-F5).
