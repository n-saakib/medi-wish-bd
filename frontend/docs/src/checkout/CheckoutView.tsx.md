# `src/checkout/CheckoutView.tsx`

Source: [`src/checkout/CheckoutView.tsx`](../../../src/checkout/CheckoutView.tsx)

## Purpose and behavior

The `/checkout` page body (Ticket 25, plan §7.2), following `agent-docs/ui-design/checkout.html`.

- **Mode.** While the session restores only the loading state shows and nothing is requested. Then a guest checks out the tab's cart (priced by [`requestCartQuote`](../lib/cartQuote.ts.md)) and a signed-in User of any role the [account cart store](../cart/accountCartStore.ts.md). The inner form is keyed by mode and session generation, so sign-in, sign-out or expiry starts it again with no typed value, lock or confirmation; the stored placement id is not touched.
- **States.** Empty cart → `cart.empty` and **Start shopping**. A failed cart, fee or address-book read → `checkout.loadFailed` with **Try again** (retries what failed). Still loading → "Updating prices…". An UNAVAILABLE line → a warn alert linking to `/cart`, Place order disabled. A closing account (the cart's `accountState`, or an `ACCOUNT_CLOSING` answer) → danger alert, Place order disabled, the address book not read.
- **Delivery.** Account: saved addresses as radios named `{label} · {addressLine}` (no label → the line alone), the default preselected, **New address** last. Guest, or New address: recipient name, mobile (`inputMode=numeric`), address line, city with the address-book limits. Client validation before any request (trimmed, no control characters, not blank, within the limit, mobile 11 digits): `aria-invalid`, `aria-describedby` → `p.error-text[role=alert]`, focus to the first invalid field.
- **Guest email (Ticket 32 plan D12).** In guest mode only, the form reads [`loadGuestCheckoutOptions`](../lib/checkout.ts.md) once; when it answers `passwordEmail: true`, **Email (optional)** (`type="email"`, `autocomplete="email"`, hint "Only used if you ask us to email your password." linked by `aria-describedby`) follows City. A failed or refused read keeps it hidden; an account checkout never reads the options. On Place order a non-blank value is trimmed and checked with `isProfileEmail` like the other fields (inline `addresses.fieldInvalid`, focus after any invalid recipient field); a valid one is sent as the top-level `email`, a blank one omits the key.
- **Summary.** The `/cart` `.totals` rows: item count, items, You save, Delivery, `.grand` Total (`checkoutTotal`), and **Place order** (`form="checkout-form"`). `expectedTotal` is the Total shown.
- **Placement (E9).** A guest without a stored guest id gets a CSRF token, calls the binding, then stores a new id; a failed binding stores nothing and shows the failure, so the next press binds again. An account mints and stores its id. A record of the other mode is ignored and replaced only by the new id. A guest with a stored id reads its CSRF token before the request counts as sent, so a failed read shows the failure without a lock. The body is kept for **Try again**. While sending, the button reads "Placing order…" (`aria-busy`), a second press does nothing, and the fields and Summary are frozen on the submitted body.
- **Answers.** `201`/`200`/`PLACEMENT_CONFLICT` clear the id (only when the stored record still holds the answered id); a guest's cart is cleared, an account's is reloaded, and [`OrderPlaced`](OrderPlaced.tsx.md) replaces the form. A network error, `5xx` or unreadable answer (including a conflict without a valid Tracking Number) locks the form: fields keep their values and are `disabled`, Place order is disabled, and **Try again** beside the danger alert resends the same id and body; cart, quote, fee or closing changes do not unlock it. On **Try again** only `400`, `404` or `409` end the lock; a guest `403` there keeps id and lock. Outside a lock a guest `403` clears the id. `CHECKOUT_CHANGED` re-reads the cart and fee and shows the new total once it arrives, keeping the id and typed fields; the alert and Place order wait until the fee and (guest) the re-quote have arrived. An account cart reload is not waited for: a failed one fires no update (plan §12). An account `404` reloads the book, preselects its default and shows `errors.checkDetails`. A `400` shows `errors.checkDetails`. An account `401` is always the session's expiry path. A failure before any request was built (for example no `crypto.randomUUID`) shows the failure line without a lock; the next press starts again.
- **Privacy.** Leaving the page (`pagehide`) drops the confirmation. Only the id record touches web storage.

`api` is an optional test seam (`ApiClientOptions`); with it the CSRF token comes from a session client on the same seam (the shared `guestCsrfToken`), and it is passed on to `OrderPlaced` for the Ticket 32 password email.

## Verification

[`CheckoutView.test.tsx`](../../tests/CheckoutView.test.tsx.md) (U-F5–U-F10, Ticket 32 guest email); browser specs `checkout*.spec.ts`.

## Ticket 65

The recipient mobile is a typed numeric field (`digitHandlers`), and the placement request carries `latinDigits(mobile)`; money text uses `formatTaka(…, locale)`.
