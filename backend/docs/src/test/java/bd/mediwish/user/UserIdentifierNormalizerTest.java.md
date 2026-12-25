# `UserIdentifierNormalizerTest.java`

Source: [`src/test/java/bd/mediwish/user/UserIdentifierNormalizerTest.java`](../../../../../../../src/test/java/bd/mediwish/user/UserIdentifierNormalizerTest.java)

## Purpose

Unit test of the locked trim/lowercase username and email rules, mobile handling (trimmed, Bengali digits to Latin) and blank optional email.

Ticket 65 U-B8: `mobile()` and the mobile candidate of `normalize()` map Bengali digits to Latin, Latin input and other Bengali characters are unchanged, and `username()` and `email()` never map (a Bengali-digit username or email is only trimmed and lower-cased).

Ticket 77: `signInKey()` folds case, outer spaces, Bengali digits, `ſ`, `ı`, the Kelvin sign and `ß`/`ẞ` (both reach `SS`), and cuts to 320 characters after upper-casing.
