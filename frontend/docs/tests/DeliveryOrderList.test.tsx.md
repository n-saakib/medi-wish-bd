# `tests/DeliveryOrderList.test.tsx`

Source: [`tests/DeliveryOrderList.test.tsx`](../../tests/DeliveryOrderList.test.tsx)

## Purpose

Ticket 40 U-F5 component tests of [`DeliveryOrderList`](../src/delivery/DeliveryOrderList.tsx.md): a Customer is sent to `/account` with no request; the Ready tab's cards (chip, call link, address, closed products, cash, Picked up or the not-ready line); On the way without actions and both empty states; one pickup with the version despite a double press, then the Ready reload, heading focus and "Picked up."; Back and Escape; `404`, `409` (still Ready or On the way) and lost answers (On the way or gone) told politely; a lost answer while still Ready shows the failure, and Try again reloads only the list; a failed list read with Try again.
