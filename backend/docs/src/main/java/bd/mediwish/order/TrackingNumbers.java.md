# `TrackingNumbers.java`

Source: [`src/main/java/bd/mediwish/order/TrackingNumbers.java`](../../../../../../../src/main/java/bd/mediwish/order/TrackingNumbers.java)

Tracking Number generation (Ticket 25): `MW-XXXX-XXXX` over the Crockford alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (no `I`, `L`, `O`, `U`), from the injected `SecureRandom`. `FORMAT` is the pattern; `symbols(random, n)` is shared with `GuestPasswords`. Uniqueness is the database's job (`uk_orders_tracking`); the service retries a taken number at most five times.

Ticket 30 adds `normalize(raw)`: refuses null and non-ASCII input, strips, upper-cases with `Locale.ROOT` and requires a full `FORMAT` match, else `InvalidRequestException` (`400`). Covered by `TrackingNumbersTest`.

## Ticket 27 online payment start

The class, `normalize` and `symbols` are public: the payment body parser normalizes Tracking Numbers the same way, and `MerchantReferences` draws its 20 symbols from the same alphabet.
