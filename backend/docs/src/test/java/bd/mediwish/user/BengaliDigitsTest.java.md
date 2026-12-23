# `BengaliDigitsTest.java`

Source: [`src/test/java/bd/mediwish/user/BengaliDigitsTest.java`](../../../../../../../src/test/java/bd/mediwish/user/BengaliDigitsTest.java)

Ticket 65 U-B8 unit test of the one shared mapper `BengaliDigits.toLatin`, in two tests: each of U+09E6 to U+09EF maps to 0 to 9, also mixed with Latin digits, the taka sign, letters and joiners, keeping length and order; everything else is returned unchanged, including `null`, Latin text, other Bengali letters and signs, the neighbouring code points, the zero-width joiners and digits of other scripts.
