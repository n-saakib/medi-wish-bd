# `tests/OrderPlaced.test.tsx`

Source: [`tests/OrderPlaced.test.tsx`](../../tests/OrderPlaced.test.tsx)

## Purpose

Mounted jsdom coverage of [`OrderPlaced`](../src/checkout/OrderPlaced.tsx.md) inside the real providers.

- U-F11 the heading receives focus; a new guest Order shows the Tracking Number and password each in one `<code>` inside a `.secret-value` with **Copy**, and no `setItem` call contains the password; a replay and a conflict show "already placed" as plain text with only the Tracking Number (guest: support line; conflict: "Your cart was emptied.", no amount); `pagehide` and unmount remove the password from the DOM, and `pagehide` removes **Email it to me** with it; the two guest Copy buttons are named "Copy Tracking Number" and "Copy Password", each writes its value and announces it ("Tracking Number copied.", then "Password copied.").
- Ticket 33 U-F4: the account views (new, replay, conflict) have one secondary **My orders** link to `/account/orders`, keep **Continue shopping** the only primary, show no password and neither the support line nor "Your cart was emptied."; the guest views (new, replay, conflict) have no My orders link.
- U-F12 the save prompt shows the change notice and posts `{id, label: null, …draft, isDefault: false}`, then "Address saved." with the stale change notice gone; it is absent without a draft, for a guest and for a full book; `ADDRESS_BOOK_FULL` shows its message while the Order stays shown.

- Ticket 30 U-F4: no guest variant (new, replay, conflict) shows a link to tracking; the guest keeps the Tracking Number and password on screen instead.

- Ticket 32 (D11): **Email it to me** appears as the one secondary button right after the password Copy only with `passwordEmail` and the password (no address input); the send carries exactly `commandId`, `trackingNumber`, `password` with CSRF and cookies; `SENT` shows the focused success alert and no button; `FAILED` and `UNKNOWN` show their alerts with **Try again** under a new id; no answer, a `503` and an unreadable answer show the uncertain alert and **Try again** reuses the id; `409 PASSWORD_EMAIL_UNAVAILABLE` shows the unavailable alert with no button; the button is disabled and `aria-busy` in flight and sends once.
