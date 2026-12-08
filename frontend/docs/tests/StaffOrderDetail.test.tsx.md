# `tests/StaffOrderDetail.test.tsx`

Source: [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx)

## Purpose

Ticket 34 U-F3: [`StaffOrderDetail`](../src/staffOrders/StaffOrderDetail.tsx.md) through the session provider with a restored Admin session. jsdom has no modal dialogs, so `showModal`/`close` are polyfilled (keeping `open` and firing `close`).

Covers: the found view (chips, meta line, breadcrumb, line, totals, three closed disclosures, only Confirm order); a Confirmed Order's history with actor and "Staff" and no Confirm order; one confirm with the loaded version despite a double press, disabled dialog buttons while pending, "Order confirmed." and heading focus; Cancel without a request and focus back on Confirm order; a `409` reload with the stale alert; a lost answer reloading once into "went through" (same user), stale (another user) or the failure with **Try again** (still Placed); **Try again** only reloading, with Confirm order hidden until a held reload settles; a `403` keeping the Order with no reload; not found for a malformed id (no request) and a `404` with the one Orders link; and a failed load with **Try again**.

Ticket 27 U-F5: an ONLINE Order shows "Online payment" in the meta line and the Payment disclosure, and its own confirm dialog body; the COD header is unchanged.
