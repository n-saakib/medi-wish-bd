# `tests/GuestTracking.test.tsx`

Source: [`tests/GuestTracking.test.tsx`](../../tests/GuestTracking.test.tsx)

## Purpose

Ticket 30 U-F3: mounted jsdom coverage of [`TrackOrder` and `TrackedOrderView`](../src/orders/GuestTracking.tsx.md) inside the real providers ([`renderWithSession`](renderWithSession.ts.md)), with a mocked router, a stubbed `csrfToken` and `fetch` answered by `apiRoutes` with synthetic values.

- `/track` form: the heading is focused; `method="post"`, nameless `autocomplete="off"` inputs, the support line and the **My orders** link, no "Forgot password?"; bad fields are marked, the first focused and nothing sent; "Checking…" with `aria-busy` while the lookup runs, a second submit sends nothing, and the `204` pushes `/track/order`; a mismatch keeps the Tracking Number, clears the password and focuses the alert; a `429` shows the warn alert with the `clock` icon, and a `400` or a network failure shows its danger alert, keeping both fields; a lookup that answers after the form unmounted pushes nothing.
- `/track/order` view: loading, then the Order with its heading focused and **Track another order** as the only button; without access the form shows in place with the notice and a focused heading, a match reloads the Order here, and a refusal (`429`) stays in the in-place form without navigating; a failed read shows **Try again**, which reads again; **Track another order** sends one `DELETE` with the CSRF header, is disabled while it runs (a second press sends nothing) and pushes `/track` only after the `204`; a `DELETE` that answers after the view unmounted pushes nothing; a failed `DELETE` keeps the Order and focuses the alert.

The plan's shared `guestTrackingRoutes` fake (§8.2) is not used: each case declares its routes inline with `apiRoutes` and `deferred`, which these few routes need no helper for.

Run with `npx vitest run --project unit tests/GuestTracking.test.tsx`.

The tracked view shares `OrderSnapshot` with the account details, so [`OrderDetail.test.tsx`](OrderDetail.test.tsx.md) covers the chips and wording of Cancelled, Delivered and Returned Orders.

## Ticket 41

Ticket 41 U-F2: the tracker for a tracked Out for delivery Order.

## Ticket 38

Fixtures carry `cancellation` through `optionFor`; the view expects the **Cancel order** action beside **Track another order**, which the end-access tests now find by name.
