# `GuestPasswords.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswords.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswords.java)

The one-time guest Order password (Ticket 25): `generate(random)` returns `XXXX-XXXX-XXXX` (12 Crockford symbols, 60 bits). `canonical(text)` upper-cases and drops hyphens; only the canonical form is hashed with the application's Argon2id `PasswordEncoder`, so a later order-lookup ticket can accept either spelling. The plain password is shown once in the `201` answer and never stored or logged.
