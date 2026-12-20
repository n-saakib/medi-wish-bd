# `GuestOrderSearchRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java)

Ticket 44 U1 for [`GuestOrderSearchRequests`](../../../../../main/java/bd/mediwish/order/GuestOrderSearchRequests.java.md): the empty body, each filter alone and together, the accepted mobile forms (`+880 1711-000000` and others) and refused ones (wrong length, letters, misplaced `+`, `.`, `()`, non-ASCII digits), Tracking Number case and forbidden letters, explicit `null`, non-string filters, the 32-accepted and 33-refused length limit for both filters, blank, duplicate keys (last wins, as observed), unknown keys, bad pages and non-object bodies.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 (inverted case 5, Q-D6 yes): the guest search mobile and Tracking Number map Bengali digits to the stored Latin form; 10 or 12 digits, a Bengali letter, `ſ` and Arabic-Indic digits are still refused, and other non-ASCII text in a Tracking Number is still refused. Passing since Ticket 65 T4 landed the production change.

Ticket 65 T4 correction: the third Bengali mobile in `bengaliDigitMobilesNormalizeToTheStoredElevenDigits` had 10 digits; it now has 11 (`০১৭১ ১০০০ ০০০`).
