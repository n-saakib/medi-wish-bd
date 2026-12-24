# `tests/StaffOrderDetail.test.tsx`

Source: [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx)

## Purpose

Tickets 34, 37, 38, 39, 45 and 52: [`StaffOrderDetail`](../src/staffOrders/StaffOrderDetail.tsx.md) through the session provider with a restored Admin session. jsdom has no modal dialogs, so `showModal`/`close` are polyfilled (keeping `open` and firing `close`). `mount` keeps the customer-messages reads out of `requests` (they are in `messageRequests`).

## Covers

- **Details.** The found view (chips, meta line, breadcrumb, line, totals, closed disclosures, the button list, no tabs) and nothing rendered as soon as a sign-out starts; a Confirmed Order's History with its actor or "Staff" and Mark ready.
- **Guard.** A DeliveryPerson or Customer session is sent to `/account` with no detail or messages read and nothing of the Order shown.
- **Confirm.** One command with the loaded version despite a double press, disabled buttons while pending, the notice and heading focus; Cancel without a request and focus return; a `409` reload; a lost or unreadable answer reloading into "went through" or "changed"; a failed confirm (still Placed) with its alert and buttons, and **Try again** only reloading; a `403` with no reload, and Confirm order hidden during a held reload; Order not found on a `404`; a failed load.
- **Manual review.** The card on a pending Confirmed Order; Cancelled and Rejected chips with the History merge; the Approved chip, and no card without a pending review.
- **Guest password.** A `409` from the dialog reloads once with the warning; a fresh password stays until **Done**, then the next command sends the reloaded version.
- **Customer messages.** The reads after the detail, the alert and section placement, the repeated failure count, the re-read on a version change and a failed read with **Try again**.
- **Cancel order.** The action on Ready and not on Out for delivery; the dialog, counter, Keep order and Escape; blank and too-long reasons without a request; one `{version, reason}` command that stays open through a browser close; the History lines; lost and `409` answers (this user's own cancellation "went through" after either); a `400` kept in the dialog.
- **Revised contents.** Current and Original tabs with keyboard movement, the revised totals and the History line with its agreement note.

The Failed delivery, Delivered and Returned cases are covered through [`DispatchSection.test.tsx`](DispatchSection.test.tsx.md), collection through [`CollectionSection.test.tsx`](CollectionSection.test.tsx.md).
