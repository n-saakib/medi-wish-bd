# `GuestCheckoutCookie.java`

Source: [`src/main/java/bd/mediwish/order/GuestCheckoutCookie.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestCheckoutCookie.java)

The guest binding cookie `MW_GUEST_CHECKOUT` (Ticket 25, E2/O2): 32 random bytes as unpadded Base64url, `HttpOnly`, `SameSite=Lax`, `Path=/api/checkout`, `Secure` when `app.auth.cookie.secure` is on, and no `Max-Age` (a browser-session cookie).

- `bind(request, response)`: one usable value is set again unchanged; otherwise (missing, blank, oversized, duplicated or outside `[A-Za-z0-9_-]{1,64}`) a new value is issued, so the shopper can always recover.
- `requireScope(request)`: needs exactly one usable value, else `GuestCheckoutBindingException` (`403`); returns `hash(value)`, the SHA-256 hex stored in `orders.guest_binding_hash`. The raw value is never stored or logged.

Deviation from the plan (recorded): the plan only states "not blank, at most 64 characters"; usable values are narrowed to the Base64url alphabet, still within that rule, so every value set back is header-safe.
