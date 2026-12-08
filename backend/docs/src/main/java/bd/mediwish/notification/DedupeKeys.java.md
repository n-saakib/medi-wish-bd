# `DedupeKeys.java`

Source: [`src/main/java/bd/mediwish/notification/DedupeKeys.java`](../../../../../../../src/main/java/bd/mediwish/notification/DedupeKeys.java)

`next(random)`: 20 random Crockford Base32 symbols (no I, L, O, U), generated once per delivery at fan-out and resent unchanged on every attempt. The shape matches `ck_notification_deliveries_key` and SSL Wireless `csms_id` (alphanumeric, at most 20); uniqueness is `uk_notification_deliveries_key`'s. Unit test: [`DedupeKeysTest`](../../../../../test/java/bd/mediwish/notification/DedupeKeysTest.java.md).
