# `GuestCheckoutCookie.java`

Source: [`src/main/java/bd/mediwish/order/GuestCheckoutCookie.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestCheckoutCookie.java)

The guest binding cookie `MW_GUEST_CHECKOUT` (Ticket 25, E2/O2): 32 random bytes as unpadded Base64url, `HttpOnly`, `SameSite=Lax`, `Path=/api/checkout`, `Secure` when `app.auth.cookie.secure` is on, and no `Max-Age` (a browser-session cookie).

- `bind(request, response)`: one usable value is set again unchanged; otherwise (missing, duplicated or not exactly `[A-Za-z0-9_-]{43}`, the shape the server issues) a new value is issued, so the shopper can always recover.
- `requireScope(request)`: needs exactly one usable value, else `GuestCheckoutBindingException` (`403`); returns `hash(value)`, the SHA-256 hex stored in `orders.guest_binding_hash`. The raw value is never stored or logged.

Only the issued shape is usable, so a short, guessable value planted by another origin that can set cookies for the site (cookie tossing) is replaced rather than kept as a placement scope, and every value set back is header-safe. The plan (E2, error table, file map) records this rule.

## Ticket 27 online payment start

The class and `requireScope` are public so the guest payment-start route in the `payment` package uses the same binding check, before reading its body.
