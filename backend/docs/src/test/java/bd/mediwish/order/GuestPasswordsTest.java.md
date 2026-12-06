# `GuestPasswordsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestPasswordsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestPasswordsTest.java)

Ticket 25 U-B10 and U-B11 for [`GuestPasswords`](../../../../../main/java/bd/mediwish/order/GuestPasswords.java.md): passwords are 12 Crockford symbols in three hyphenated groups; the Argon2id verifier of the canonical form matches the canonical form (and the lower-case or unhyphenated spelling after `canonical`), not the raw shown text or another password. 2 tests.
