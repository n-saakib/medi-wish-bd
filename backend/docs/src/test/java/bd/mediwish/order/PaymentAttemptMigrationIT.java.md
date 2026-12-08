# `PaymentAttemptMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/PaymentAttemptMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/PaymentAttemptMigrationIT.java)

Ticket 27 IT-27-07 (migration; C25), 3 tests on fresh schemas with Liquibase run directly (the `OrderMigrationIT` pattern). The full changelog installs `027-online-payment-start` and a rerun is a no-op. An upgrade from immediately before it keeps seeded guest and account COD Orders unchanged; the guest row carries the pre-027 golden COD fingerprint computed in the test from the canonical string, and the upgraded application replays that body under its binding `200` with `COD`, while its initiation is `409 PAYMENT_CHANGED`; `ck_orders_payment` admits `ONLINE` and refuses `CARD`. Every `payment_attempts` constraint refuses one violating insert by name (`ck_payment_attempts_amount`, `_currency`, `_state`, `_open`, `uk_payment_attempts_reference`, `uk_payment_attempts_key`, `fk_payment_attempts_order`, `uk_payment_attempts_live`), while a non-`OPEN` row with a URL and a `NOT_OPENED` row beside an `OPEN` one are allowed. Forward fix only.

Ticket 32 merge: the upgrade compares rows as `to_jsonb(r) - 'guest_email'`, because the upgrade also applies the later `032-guest-password-email`, which adds `orders.guest_email` as null; every other column is still compared.
