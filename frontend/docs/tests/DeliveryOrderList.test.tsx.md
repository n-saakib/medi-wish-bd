# `tests/DeliveryOrderList.test.tsx`

Source: [`tests/DeliveryOrderList.test.tsx`](../../tests/DeliveryOrderList.test.tsx)

## Purpose

Ticket 40 U-F5 component tests of [`DeliveryOrderList`](../src/delivery/DeliveryOrderList.tsx.md): a Customer is sent to `/account` with no request; the Ready tab's cards (chip, call link, address, closed products, cash, Picked up or the not-ready line); On the way without actions and both empty states (checked after the last card leaves); one pickup with the version despite a double press, then the Ready reload, heading focus and "Picked up."; `404`, `409` (still Ready or On the way) and lost answers (On the way or gone) told politely, each after exactly one `POST`; a lost answer while still Ready shows the failure, and Try again reloads only the list; a failed list read with Try again.

Review fixes (L1-L3): a second pickup in a row clears the status first and announces "Picked up." again; an unproven lost answer (more than 20 Ready, or On the way pages not fully read) says "This order changed" instead of "no longer assigned"; picking up the last card of Ready page 2 reloads page 1.

Review round 2: a lost answer read from an emptied Ready page 2 says "This order changed", not "no longer assigned"; a pickup that went through still says "Picked up." beside the failure when the Ready reload fails.

## Ticket 41 (U-F3)

The helpers open the Ready tab explicitly (the default is To deliver) and Ticket 40 cases were adapted. New: To deliver cards with the Retry chip and previous attempt (first line of the card body, wrapping `.review-reason`); Delivered confirmation (one `{version}` request despite a double press, "Marked delivered.", heading focus); Back and Escape focus return (Picked up, Delivered and Couldn't deliver); the failed-attempt dialog (inline errors with `aria-describedby`, stripped note sent, `400` keeps it open); an invalid answer status; a refused and lost-answer matrix (`404`, `409` gone or changed, lost answer gone, other version, same version, scan bound reached; a `500` and an unreadable answer judged like a lost one) on Delivered, plus the `404` on Couldn't deliver (only a note's `400` may keep that dialog open) since both share `record()`; and the last-page fallback.

## Ticket 43

U-F5: the Cancel requested chip, the warning, **Delivered** secondary and still sending, A request arriving or a staff return meanwhile shows as the "changed" and "already updated" outcomes of the refused matrix.

## Ticket 69

Signing out empties the page as soon as it starts, and a browser close during a held pickup reopens the dialog.
