# `tests/OrderPlaced.test.tsx`

Source: [`tests/OrderPlaced.test.tsx`](../../tests/OrderPlaced.test.tsx)

## Purpose

Mounted jsdom coverage of [`OrderPlaced`](../src/checkout/OrderPlaced.tsx.md) inside the real providers.

- U-F11 the heading receives focus; a new guest Order shows the Tracking Number and password each in one `<code>` inside a `.secret-value` with **Copy**, and no `setItem` call contains the password; an account Order has no password; a replay and a conflict show "already placed" as plain text with only the Tracking Number (guest: support line; conflict: "Your cart was emptied.", no amount); `pagehide` and unmount remove the password from the DOM; **Copy** writes the Tracking Number and says "Tracking Number copied."; the two guest Copy buttons are named "Copy Tracking Number" and "Copy Password", and copying the password then announces "Password copied.".
- Ticket 33 U-F4: the account new, replay and conflict views have one secondary **My orders** link to `/account/orders` and keep **Continue shopping** the only primary; the guest views have no My orders link.
- U-F12 the save prompt shows the change notice and posts `{id, label: null, …draft, isDefault: false}`, then "Address saved." with the stale change notice gone; it is absent without a draft, for a guest and for a full book; `ADDRESS_BOOK_FULL` and `ADDRESS_CHANGE_LIMIT_REACHED` show their messages while the Order stays shown.

- Ticket 30 U-F4: no guest variant (new, replay, conflict) shows a link to tracking; the guest keeps the Tracking Number and password on screen instead.

- Ticket 32 (D11): **Email it to me** appears as the one secondary button right after the password Copy only with `passwordEmail` and the password (no address input); the send carries exactly `commandId`, `trackingNumber`, `password` with CSRF and cookies; `SENT` shows the focused success alert and no button; `FAILED` and `UNKNOWN` show their alerts with **Try again** under a new id; no answer, a `5xx` and an unreadable answer show the uncertain alert and **Try again** reuses the id; `403`, `400`, `415`, `409 ID_CONFLICT`, `409 PASSWORD_EMAIL_UNAVAILABLE`, `401` and `429` show the unavailable alert with no button; the button is disabled and `aria-busy` in flight and sends once; `pagehide` removes it with the password.
- Ticket 27 U-F4: a COD Order is unchanged; an ONLINE new guest, account and replayed Order shows the online note (from `PayOnline`) and one primary **Pay ৳44.25 online**, with the guest password above Pay; a conflict shows no Pay. A new guest ONLINE Order with `passwordEmail` keeps Pay the one primary and **Email it to me** secondary (merge of Tickets 27 and 32).
