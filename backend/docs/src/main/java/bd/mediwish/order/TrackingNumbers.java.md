# `TrackingNumbers.java`

Source: [`src/main/java/bd/mediwish/order/TrackingNumbers.java`](../../../../../../../src/main/java/bd/mediwish/order/TrackingNumbers.java)

Tracking Number generation (Ticket 25): `MW-XXXX-XXXX` over the Crockford alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (no `I`, `L`, `O`, `U`), from the injected `SecureRandom`. `FORMAT` is the pattern; `symbols(random, n)` is shared with `GuestPasswords`. Uniqueness is the database's job (`uk_orders_tracking`); the service retries a taken number at most five times.

Ticket 30 adds `normalize(raw)`: refuses null and non-ASCII input, strips, upper-cases with `Locale.ROOT` and requires a full `FORMAT` match, else `InvalidRequestException` (`400`). Covered by `TrackingNumbersTest`.

Ticket 65: `normalize(raw)` first maps Bengali digits to Latin ([`BengaliDigits`](../user/BengaliDigits.java.md)), then refuses any remaining non-ASCII character (still before upper-casing, so `ſ` is not turned into `S`; a Bengali letter stays refused), strips, upper-cases and checks `FORMAT`. This serves the guest lookup and the staff guest search; `NotificationStatusController` does not use it and keeps refusing every non-ASCII Tracking Number. The guest lookup limiter keys on the normalized number, so a Bengali-digit form spends the same bucket as its Latin form (`BengaliDigitsIT`).
