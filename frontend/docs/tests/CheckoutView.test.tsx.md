# `tests/CheckoutView.test.tsx`

Source: [`tests/CheckoutView.test.tsx`](../../tests/CheckoutView.test.tsx)

## Purpose

Mounted jsdom coverage of [`CheckoutView`](../src/checkout/CheckoutView.tsx.md) inside the real `SessionProvider` with [`AccountCartSync`](../src/cart/AccountCartSync.tsx.md). Guest mode uses `apiRoutes` (fee, quote via `cartQuoteRoute`, binding, guest placement); account mode the `accountCartRoutes` fake server with an `intercept` for the address book and `/api/user/me/orders`.

- U-F5 saved-address radios named `{label} · {addressLine}` with the default preselected and New address revealing the fields; an empty book shows the fields; while the session restores only the loading state shows, nothing is requested and a stored account id is kept and then sent; a staff session places like a Customer; the guest body carries the trimmed typed address and the displayed total, after the binding.
- U-F6 invalid guest fields: `aria-invalid`, `aria-describedby` → `role="alert"`, focus on the first invalid field, no binding or placement request.
- U-F7 empty cart (no fee read), unavailable line (cart link, Place order disabled), closing account (no address-book read), load failure and **Try again**.
- U-F8 a double click sends one request and the busy button reads "Placing order…"; `400` keeps the id; a network error locks the fields and Summary with **Try again** outside the alert, which resends the same body; a guest `403` clears the id outside a lock and keeps id and lock on **Try again**; an account cart reloaded to empty during the request leaves the frozen form; an account turning closing during a lock leaves the lock, Summary and **Try again** (same body); sign-out during a lock starts the guest form and keeps the account record; a failure before any request (`randomUUID` throws) shows the failure without a lock; an account `401` on **Try again** takes the expiry path, keeps the record and makes no guest request; an account record in guest mode is replaced after a new binding; a failed binding stores nothing and the next press binds again.
- U-F9 `CHECKOUT_CHANGED` shows the new total and keeps id and fields; a guest `PLACEMENT_CONFLICT` shows "already placed" and "Your cart was emptied.", empties the cart and clears the id; a conflict without a Tracking Number locks the form; an account conflict whose cart holds lines offers **View cart**; an account `404` reloads the book and preselects its new default with the same id.
- U-F10 a guest Order empties the cart and shows the password, which no storage holds; an account Order reloads the cart and offers no **View cart** once it is empty; an account replay keeps the lines and offers **View cart**; no **View cart** while only the stale copy is known (reload held, then failed).
