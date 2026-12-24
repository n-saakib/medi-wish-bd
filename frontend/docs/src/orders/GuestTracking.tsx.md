# `src/orders/GuestTracking.tsx`

Source: [`src/orders/GuestTracking.tsx`](../../../src/orders/GuestTracking.tsx)

## Purpose and behavior

The Ticket 30 guest tracking pages (plan §7.2–7.3, `agent-docs/ui-design/track-order.html` and `order-detail.html`), through [`guestTracking.ts`](../lib/guestTracking.ts.md). No Tracking Number, password or Order data enters a URL, browser storage or a log.

- `TrackOrder()` — the `/track` body: the form, whose match calls `router.push('/track/order')`.
- The form (internal `TrackForm`, `.narrow-s`): `h1` "Track your order" (`tabIndex=-1`, focused on mount); labelled **Tracking Number** and **Password** fields (`input mono`, `autoComplete="off"`, `maxLength` 20; the first with `autoCapitalize="characters"`, no spell check and the `MW-XXXX-XXXX` placeholder; the second `type="password"`); **Track** (`btn btn-primary btn-block`); the support line "Lost your password? Contact Medi Wish support to get a new password." and "Ordered while signed in? **My orders**" (`/account/orders`).
  - `<form method="post" noValidate>` with nameless inputs: a submit before hydration puts nothing in the URL and sends no value.
  - A bad shape (plan D7) marks each bad field (`aria-invalid`, `aria-describedby`, a `p.error-text role="alert"`), focuses the first and sends nothing.
  - While the lookup runs, **Track** is disabled, reads "Checking…" and has `aria-busy`; a ref guard makes a double submit one request.
  - An answer that arrives after the form unmounted (the user went elsewhere) is dropped, so it never navigates back.
  - Outcomes, each alert focused on show: a mismatch (danger) keeps the Tracking Number and clears the password; the limit shows a warn alert with the `clock` icon and `role="alert"` ("Too many tries. Wait 10 minutes and try again."); `400` shows "Check the Tracking Number and password and try again."; a network failure, `5xx`, `403` or an invalid answer shows "We couldn’t reach Medi Wish. Try again." Both fields are kept except after a mismatch.
- `TrackedOrderView()` — the `/track/order` body, read on every arrival (reload, Back and Forward):
  - Loading: `h1` "Order details" and the status "Loading your order…".
  - Found: the shared [`OrderSnapshot`](OrderDetail.tsx.md) with its Tracking Number `h1` focused, then a secondary **Track another order**, the view's only button. It is disabled while it runs, sends `DELETE` and navigates to `/track` only after the `204` and only if the view is still mounted; on failure the Order stays and a focused danger alert says "We couldn’t reach Medi Wish. Try again."
  - No access (`401`): the form in place, without a URL change, with the info alert "Enter your Tracking Number and password again."; a match reloads the Order in place.
  - Other failures: `h1` "Order details", a focused danger alert and **Try again**, which moves focus to the `h1` and reads again.

## Design deviations (plan 7.6)

No "Forgot password?" link and no "or reset your password" in the limit copy (Ticket 31 on hold): the support line replaces them. The width is `.narrow-s` (560 px) instead of 440 px, and `mt-24` spacing replaces the `hr`. The tracked view has Ticket 33's exclusions (no Cancel, progress tracker, removed lines or hotline) and adds **Track another order**.

## Ticket 35

`TrackedOrderView` passes the same Paid row and a [`RefundPanel`](RefundPanel.tsx.md) to `OrderSnapshot`. Its module-level gateway submits with the CSRF token and rereads with `loadTrackedOrder`; a `401` from either ends on the no access view.

## Verification

`tests/GuestTracking.test.tsx` (U-F3); browser spec `guestOrderAccess.spec.ts` ([ticket-30-e2e.md](../../ticket-30-e2e.md)).

## Ticket 37

A rejected tracked Order shows only **Cancelled** through `OrderSnapshot`; no reason or review is shown (OQ4).

## Ticket 38

The tracked-Order view shows the same [`CancelOrder`](CancelOrder.tsx.md) control (its `action` in the snapshot header, its notices below it): it sends `cancelTrackedOrder` with the guest CSRF token, reloads with `loadTrackedOrder`, and a `401` returns the view to the track form.

Merge with Ticket 38 (2026-12-13): the tracked view wraps the snapshot in `CancelOrder` and passes the `RefundPanel` as `refund`, as the account detail does.

## Ticket 65

The Tracking Number is a typed numeric field (`digitHandlers`) and the lookup sends `latinDigits(trackingNumber)`; the guest password in the same form is never altered, and any other non-ASCII character in the Tracking Number is still refused.
