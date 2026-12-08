# `tests/PayOnline.test.tsx`

Source: [`tests/PayOnline.test.tsx`](../../tests/PayOnline.test.tsx)

Ticket 27 U-F3: [`PayOnline`](../src/checkout/PayOnline.tsx.md) mounted with a recording API seam (guest) or a session source (account); `openGatewayPage` is mocked because jsdom cannot observe `location.assign`.

- **Sending.** One request per double click; the busy button reads "Opening payment…" with `aria-busy`; the guest request carries CSRF and the body `{trackingNumber, attemptKey, expectedAmount}`; the account request goes through `authenticatedFetch` with a 30 s timeout; no storage holds the key.
- **Answers.** `OPEN` opens the gateway URL and keeps the button busy; `VERIFYING` shows the focused notice with **Check again** (same key) and the actor's link (Track order for a guest, My orders for an account); `PAYMENT_IN_PROGRESS` shows the notice without Check again; a lost answer, `5xx` or invalid answer shows "We couldn’t reach Medi Wish. Try again." and **Try again** resends the same key; `PAYMENT_UNAVAILABLE` sends a new key on **Try again**; `PAYMENT_CHANGED`, `NOT_FOUND` and `403` show their message with the actor's link and no Pay.
