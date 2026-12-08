# `tests/PayOnline.test.tsx`

Source: [`tests/PayOnline.test.tsx`](../../tests/PayOnline.test.tsx)

Ticket 27 U-F3: [`PayOnline`](../src/checkout/PayOnline.tsx.md) mounted with a recording API seam (guest) or a session source (account); `openGatewayPage` is mocked because jsdom cannot observe `location.assign`.

- **Note.** "Pay ৳117.25 online to complete your order." shows with the Pay button and is gone once the notice shows.
- **Sending.** One request per double click; the busy button reads "Opening payment…" with `aria-busy`; the guest request carries CSRF and the body `{trackingNumber, attemptKey, expectedAmount}`; the account request goes through `authenticatedFetch` with a 30 s timeout; no storage holds the key.
- **Answers.** `OPEN` opens the gateway URL and keeps the button busy, and with fake timers the button is pressable again after 10 s, resends the same key and body, and unmounting leaves no timer; `VERIFYING` shows the focused notice with **Check again** (same key) and the actor's link (Track order for a guest, My orders for an account); `PAYMENT_IN_PROGRESS` shows the notice without Check again; a lost answer, `5xx` or invalid answer shows "We couldn’t reach Medi Wish. Try again." and **Try again** resends the same key; `PAYMENT_UNAVAILABLE` sends a new key on **Try again**; `PAYMENT_CHANGED`, `NOT_FOUND` and `403` show their message with the actor's link and no Pay.
- **Notice kept.** A **Check again** that gets a lost answer, `5xx`, `403`, `PAYMENT_CHANGED` or another `VERIFYING` keeps the notice and Check again with the same key and refocuses it; a `PAYMENT_UNAVAILABLE` on Check again shows its message and the next Try again uses a new key; the notice's description is "Please don’t pay again."; a repeated Try again failure refocuses the alert.
- **Unmount.** An `OPEN` answer that arrives after the view is unmounted does not open the gateway page.
