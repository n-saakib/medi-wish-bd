# `src/checkout/PayOnline.tsx`

Source: [`src/checkout/PayOnline.tsx`](../../../src/checkout/PayOnline.tsx)

## Purpose and behavior

**Pay ৳X online** on the "Order placed" view of an ONLINE Order (Ticket 27, plan §7.2, D6, D19), rendered by [`OrderPlaced`](OrderPlaced.tsx.md). It starts one Payment Attempt through [`startGuestPayment` / `startAccountPayment`](../lib/checkout.ts.md).

- **Pay view.** The muted note "Pay ৳X online to complete your order." sits above the primary **Pay ৳X online** and shows only in this view, so the page never asks for payment beside "Please don’t pay again." (D19).
- **Key.** The first press mints an `attemptKey` (`crypto.randomUUID`) held in a ref for the life of the view; it is never written to storage or a URL. Try again and Check again resend the same key and body (`{trackingNumber, attemptKey, expectedAmount}` with the total shown), so they can only replay. Only `PAYMENT_UNAVAILABLE` drops the key, so the next press opens a new attempt (O6).
- **Sending.** The pressed button is disabled with `aria-busy` and reads "Opening payment…"; a double click sends one request. A guest request takes a fresh CSRF token; an account one goes through the session (30 s timeout).
- **Answers.** `OPEN` → `openGatewayPage(gatewayUrl)`; the button stays busy and the checkout's `pagehide` discards the view and the password. If the tab is still on the view 10 s later (Stop, Esc, an unreachable or blocked gateway page), the button is pressable again and resends the same key and body, so it can only replay (plan §12, T3 deviation 8); unmounting cancels that timer. `VERIFYING` → a focused notice (a region named by its h2 "Confirming your payment", "Please don’t pay again." and the actor's link) and a ghost **Check again**. `PAYMENT_IN_PROGRESS` → the same notice without Check again. A lost answer, `5xx` or unreadable answer → "We couldn’t reach Medi Wish. Try again." with **Try again** (same key). `PAYMENT_UNAVAILABLE` → its message with **Try again** (new key). `PAYMENT_CHANGED` → its message; `NOT_FOUND`, `403` and other refusals → their `errors` message; each with the actor's link and no Pay or Try again. Messages are focused danger alerts.
- **The notice is never lost.** Once the verifying notice is shown, a **Check again** that answers anything but `OPEN` or `PAYMENT_UNAVAILABLE` (a definite "no session was opened") keeps the notice and Check again, so the customer is still told not to pay again (D19). This includes `PAYMENT_CHANGED` and `NOT_FOUND`, which 7.2 maps to their message on a first press: an uncertain attempt may still be live, so the view never invites a second payment (plan §12, T3 deviation 6). The notice region is described by its "Please don’t pay again." paragraph (`aria-describedby`), and each answer moves focus to the notice or re-announces the alert, even when the outcome repeats.
- **Leaving ends it.** A request still pending when the view unmounts (for example after **My orders** or **Continue shopping**) is ignored: it neither opens the gateway page nor updates the view (D6).
- **The actor's link.** Account → **My orders** (`/account/orders`); guest → **Track order** (`/track`).

## Verification

[`PayOnline.test.tsx`](../../tests/PayOnline.test.tsx.md) (U-F3); the `pagehide` discard in [`CheckoutView.test.tsx`](../../tests/CheckoutView.test.tsx.md); browser specs `onlineCheckout*.spec.ts`.
