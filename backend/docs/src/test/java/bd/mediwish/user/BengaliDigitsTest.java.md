# `BengaliDigitsTest.java`

Source: [`src/test/java/bd/mediwish/user/BengaliDigitsTest.java`](../../../../../../../src/test/java/bd/mediwish/user/BengaliDigitsTest.java)

## Purpose and test boundary

Ticket 65 U-B8 unit test of the one shared mapper `BengaliDigits.toLatin`: each of U+09E6 to U+09EF maps to 0 to 9, mixed Latin and Bengali digits map digit by digit, Latin text is unchanged, `null` stays `null`, other Bengali letters, signs, the taka sign and the neighbouring code points U+09E4, U+09E5 and U+09F0, the zero-width joiners, digits of other scripts (Arabic-Indic, Devanagari, fullwidth) are never touched, and length and order are preserved.

## Verification

Passing since Ticket 65 T4 added `bd.mediwish.user.BengaliDigits` (public final, null-safe).
