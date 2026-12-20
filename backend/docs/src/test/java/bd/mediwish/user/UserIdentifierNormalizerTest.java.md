# `UserIdentifierNormalizerTest.java`

Source: [`src/test/java/bd/mediwish/user/UserIdentifierNormalizerTest.java`](../../../../../../../src/test/java/bd/mediwish/user/UserIdentifierNormalizerTest.java)

## Purpose

Unit test of the locked trim/lowercase username and email rules, trim-only mobile handling and blank optional email.

## Verification

1 test.

Verified 2026-09-27 on `ed1e006`: `./mvnw.cmd -o verify` passed 171 unit and 109 integration tests (1 expected compatibility skip); `./mvnw.cmd -o -Pcompatibility verify` passed 171 and 109 with no skip.

## Ticket 65 (Bangla default)

Ticket 65 U-B8: `mobile()` and the mobile candidate of `normalize()` map Bengali digits to Latin (`০১৭১২৩৪৫৬৭৮` gives `01712345678`), Latin input and other Bengali characters are unchanged, and `username()` and `email()` never map (a Bengali-digit username or email is only trimmed and lower-cased). Mapping cases are red until T4; the negatives pass today. 3 tests.
