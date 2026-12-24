# `tests/GuestOrderList.test.tsx`

Source: [`tests/GuestOrderList.test.tsx`](../../tests/GuestOrderList.test.tsx)

## Purpose

Ticket 44 U-F2: [`GuestOrderList`](../src/staffOrders/GuestOrderList.tsx.md) through the session provider with a restored Admin session and a recording search server. Covers the unfiltered page 1 (body, heading, both notes, caption, five columns, Tracking Number link, `+880 1711-000000`, "Showing 1-20 of 23"), `autoComplete="off"` on both inputs, nothing rendered while a sign-out is held, Filter sending normalized values and the pager using the last applied filters rather than unsubmitted input, inline errors linked by `aria-describedby` with focus and no request, Clear (inputs, errors and page reset), the empty sentence without table or pager, a failed load as one focused alert with **Try again** (same search again, heading focused; after a failed filtered search it repeats that filter), only the last request's answer shown, and a Customer sent to `/account` without a request.

**Ticket 37 (U-F4).** A rejected guest Order shows the red Cancelled chip (in the same opening test).
